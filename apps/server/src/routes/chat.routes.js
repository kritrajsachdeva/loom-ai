const express = require("express");
const { z } = require("zod");
const { validateEnv } = require("../config/env");
const { requireAuth } = require("../middleware/auth");
const {
  chatIpLimiter,
  chatUserLimiter,
} = require("../middleware/rate-limit");
const { asyncWrap } = require("../middleware/async-wrap");
const { runPipeline } = require("../orchestrator/run-pipeline");
const {
  createConversation,
  getConversation,
  getRecentHistory,
  getHistoryBeforeLastUserMessage,
  getLatestConversationAttachments,
  removeTrailingAssistantAfterLastUser,
  truncateConversationFromMessage,
  addMessage,
} = require("../services/conversations.service");
const { saveRun } = require("../services/runs.service");
const { logger } = require("../utils/logger");
const { redact } = require("../utils/redact");

const router = express.Router();

const attachmentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(260),
  mimeType: z.string().max(120).optional(),
  size: z.number().optional(),
  kind: z.enum(["text", "pdf", "document", "image"]),
  previewFormat: z.string().max(40).optional(),
  language: z.string().max(40).optional(),
  textContent: z.string().max(150000).optional(),
  previewHtml: z.string().max(150000).optional(),
  dataUrl: z.string().max(6000000).nullable().optional(),
});

function getChatSchema(maxInputChars) {
  return z.object({
    conversationId: z.string().trim().min(1).optional(),
    message: z
      .string()
      .trim()
      .min(1, "Please enter a message.")
      .max(
        maxInputChars,
        `Message exceeds maximum length of ${maxInputChars} characters.`,
      ),
    attachments: z.array(attachmentSchema).max(5).optional().default([]),
    customInstructions: z.string().trim().max(1500).optional().default(""),
    regenerate: z.boolean().optional().default(false),
    editMessageId: z.string().trim().min(1).optional(),
    modePreference: z
      .enum(["auto", "single", "multi"])
      .optional()
      .default("auto"),
  });
}

router.post(
  "/",
  requireAuth,
  chatIpLimiter,
  chatUserLimiter,
  asyncWrap(async (req, res) => {
    const env = validateEnv();
    const parsed = getChatSchema(env.MAX_INPUT_CHARS).safeParse(req.body);

    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || "Invalid chat request.";
      return res.status(400).json({ success: false, error: msg });
    }

    const {
      message,
      conversationId: requestedConvId,
      attachments,
      customInstructions,
      regenerate,
      editMessageId,
      modePreference,
    } = parsed.data;
    let conversationId = requestedConvId;

    if (conversationId) {
      const existing = await getConversation(conversationId, req.userId);
      if (!existing) {
        return res
          .status(404)
          .json({ success: false, error: "Conversation not found." });
      }
    } else {
      const created = await createConversation(req.userId);
      conversationId = created.id;
    }

    let history;
    if (regenerate && requestedConvId) {
      await removeTrailingAssistantAfterLastUser(conversationId);
      history = await getHistoryBeforeLastUserMessage(conversationId, 6);
    } else {
      if (editMessageId && requestedConvId) {
        await truncateConversationFromMessage(conversationId, editMessageId);
      }
      history = await getRecentHistory(conversationId, 6);
      await addMessage({
        conversationId,
        role: "user",
        content: message,
        attachments,
      });
    }

    const effectiveAttachments =
      attachments.length > 0
        ? attachments
        : await getLatestConversationAttachments(conversationId);

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort(new Error("Client disconnected"));
      }
    });

    let terminalSent = false;
    let partialText = "";
    let capturedRunId = null;
    let capturedPlan = null;
    const capturedSubtasks = new Map();
    const runStartedAt = Date.now();

    const emit = (event, data) => {
      if (event === "run_started") capturedRunId = data.runId;
      else if (event === "plan") {
        capturedPlan = data;
        for (const s of data.subtasks || []) {
          capturedSubtasks.set(s.id, {
            localId: s.id,
            title: s.title,
            taskType: s.task_type,
            prompt: s.id,
            dependsOn: s.depends_on || [],
            provider: null,
            model: null,
            output: null,
            status: "stopped",
            error: null,
            latencyMs: 0,
          });
        }
      } else if (event === "subtask_started" && capturedSubtasks.has(data.id)) {
        const cur = capturedSubtasks.get(data.id);
        cur.provider = data.provider;
        cur.model = data.model;
      } else if (event === "subtask_done" && capturedSubtasks.has(data.id)) {
        const cur = capturedSubtasks.get(data.id);
        cur.provider = data.provider;
        cur.model = data.model;
        cur.status = "done";
        cur.latencyMs = data.latencyMs;
      } else if (event === "token" && data?.text) {
        partialText += data.text;
      }

      if (res.writableEnded || abortController.signal.aborted) return;
      if (event === "done" || event === "error") terminalSent = true;
      res.write(`event: ${event}\ndata: ${JSON.stringify(redact(data))}\n\n`);
    };

    try {
      const runResult = await runPipeline({
        message,
        conversationId,
        userId: req.userId,
        history,
        attachments: effectiveAttachments,
        customInstructions,
        modePreference,
        emit,
        signal: abortController.signal,
      });

      await saveRun(runResult);
      if (runResult.finalAnswer) {
        await addMessage({
          conversationId,
          role: "assistant",
          content: runResult.finalAnswer,
          attachments: runResult.artifacts || [],
          runId: runResult.runId,
        });
      }
    } catch (err) {
      if (abortController.signal.aborted) {
        if (partialText.trim() && capturedRunId) {
          await saveRun({
            runId: capturedRunId,
            conversationId,
            userMessage: message,
            mode: capturedPlan?.mode || "single",
            plan: capturedPlan || {},
            plannerSource: "llm",
            promptVersions: {},
            finalAnswer: partialText,
            degraded: false,
            totalLatencyMs: Date.now() - runStartedAt,
            status: "stopped",
            subtasks: Array.from(capturedSubtasks.values()),
          });
          await addMessage({
            conversationId,
            role: "assistant",
            content: partialText,
            runId: capturedRunId,
          });
        }
      } else {
        logger.error("Chat SSE pipeline error:", redact(err.message));
        emit("error", {
          message:
            "The AI services are busy right now. Please try again in a moment.",
        });
      }
    } finally {
      if (
        !terminalSent &&
        !res.writableEnded &&
        !abortController.signal.aborted
      ) {
        emit("error", {
          message: "Stream ended unexpectedly. Please try again.",
        });
      }
      if (!res.writableEnded) {
        res.end();
      }
    }
  }),
);

module.exports = router;
