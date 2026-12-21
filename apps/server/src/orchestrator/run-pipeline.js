const crypto = require("crypto");
const { validateEnv } = require("../config/env");
const { createPlan } = require("./planner");
const { dispatchWaves } = require("./dispatcher");
const { runSpecialist, SPECIALIST_PROMPTS } = require("./specialist");
const { mergeResults } = require("./merger");
const { callModel } = require("../providers/call-model");
const { getRoleConfig } = require("../providers/registry");
const { limiter } = require("../providers/limiter");
const { classifyPrompt } = require("../router-model/classifier");
const { redact } = require("../utils/redact");
const {
  buildPdfWithMeta,
  parseRequestedPdfPages,
  suggestPdfFilename,
} = require("../utils/pdf-builder");

function isPdfCreationRequest(message = "") {
  const txt = String(message || "");
  const mentionsPdf = /\bpdf\b/i.test(txt);
  const asksToBuild =
    /\b(create|make|generate|export|save|convert|turn|build|prepare|download|compile|give)\b/i.test(
      txt,
    );
  const asksForCode =
    /\b(python|script|source code|reportlab|fpdf|pypdf|javascript|library|program)\b/i.test(
      txt,
    );
  return mentionsPdf && asksToBuild && !asksForCode;
}

function detectShortTaskType(message = "") {
  const txt = String(message || "").trim();
  if (
    /\b(code|python|javascript|typescript|sql|regex|html|css|bash|json|function|debug|refactor|script)\b/i.test(
      txt,
    )
  ) {
    return "code";
  }
  if (/\d\s*[+\-*/^=]\s*\d/.test(txt)) {
    return "reasoning_math";
  }
  return "general";
}

function shouldSkipPlannerForShortMessage(message = "") {
  const trimmed = String(message || "").trim();
  if (!trimmed || trimmed.length > 32) return false;
  if (trimmed.includes("\n")) return false;
  if (/\band\b|\bthen\b|,/i.test(trimmed)) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  return words.length <= 5;
}

async function generatePdfArtifact({
  titleFallback,
  markdown,
  onePage,
  targetPages = null,
}) {
  const headingMatch = String(markdown || "").match(/^#{1,3}\s+(.+)$/m);
  const title = headingMatch?.[1]?.trim() || titleFallback || "Loom Document";
  const resolvedTargetPages = targetPages ?? (onePage ? 1 : null);
  const { buffer, pageCount } = await buildPdfWithMeta({
    title,
    markdown,
    onePage: Boolean(onePage || resolvedTargetPages === 1),
    targetPages: resolvedTargetPages,
  });
  return {
    id: crypto.randomUUID(),
    name: suggestPdfFilename(title),
    mimeType: "application/pdf",
    size: buffer.length,
    pageCount,
    onePage: pageCount === 1 || resolvedTargetPages === 1,
    kind: "pdf",
    previewFormat: "pdf",
    textContent: markdown,
    dataUrl: `data:application/pdf;base64,${buffer.toString("base64")}`,
  };
}

function pickExpectedCandidate(roleOrTaskType, isRole = false) {
  try {
    const cfg = isRole
      ? getRoleConfig(roleOrTaskType)
      : getRoleConfig("specialist", roleOrTaskType);
    return (
      cfg.chain.find((c) => limiter.canUse(c.provider).ok) ||
      cfg.chain.find((c) => limiter.isConfigured(c.provider)) || {
        provider: null,
        model: null,
      }
    );
  } catch {
    return { provider: null, model: null };
  }
}

function buildPlannerMessageWithAttachments(message, attachments = []) {
  if (!attachments.length) return message;
  const desc = attachments
    .map((a) => {
      const preview = a.textContent
        ? `: ${a.textContent.slice(0, 400).replace(/\s+/g, " ")}`
        : "";
      return `- ${a.name} (${a.kind}${preview})`;
    })
    .join("\n");
  return `${message}\n\n[Attached files:\n${desc}\n]`;
}

async function runVisionPath({
  runId,
  conversationId,
  userId,
  message,
  history,
  attachments,
  startedAt,
  emit,
  signal,
}) {
  const imageAtts = attachments.filter((a) => a.kind === "image" && a.dataUrl);
  const textAtts = attachments.filter((a) => a.textContent);

  const plan = {
    mode: "single",
    subtasks: [
      {
        id: "t1",
        title: `Analyze ${imageAtts.length === 1 ? imageAtts[0].name : "attached images"}`,
        task_type: "general",
        prompt: message.slice(0, 2000),
        depends_on: [],
      },
    ],
  };

  emit("plan", {
    mode: "single",
    subtasks: plan.subtasks,
  });

  const expected = pickExpectedCandidate("vision", true);
  emit("subtask_started", {
    id: "t1",
    provider: expected.provider,
    model: expected.model,
  });

  const textParts = [];
  if (history.length > 0) {
    textParts.push(
      "Recent conversation context:\n" +
        history
          .slice(-4)
          .map((m) => `${m.role}: ${String(m.content).slice(0, 500)}`)
          .join("\n"),
    );
  }
  for (const att of textAtts) {
    textParts.push(
      `<attachment name="${att.name}">\n${String(att.textContent).slice(0, 20000)}\n</attachment>`,
    );
  }
  textParts.push(message);

  const userContent = [
    { type: "text", text: textParts.join("\n\n") },
    ...imageAtts.map((img) => ({
      type: "image_url",
      image_url: { url: img.dataUrl },
    })),
  ];

  const subStartedAt = Date.now();
  let fullText = "";
  let finalUsage = null;
  let usedProvider = null;
  let usedModel = null;

  try {
    const res = await callModel({
      role: "vision",
      messages: [
        {
          role: "system",
          content:
            "You are Loom AI. Answer the user accurately in Markdown based on the provided image(s) and text.",
        },
        { role: "user", content: userContent },
      ],
      json: false,
      stream: true,
      signal,
    });

    usedProvider = res.provider;
    usedModel = res.model;

    for await (const chunk of res.stream) {
      if (chunk.text) {
        fullText += chunk.text;
        emit("token", { text: chunk.text });
      }
      if (chunk.usage) finalUsage = chunk.usage;
    }

    if (!fullText.trim())
      throw new Error("Vision model returned empty response");

    const subLatencyMs = Date.now() - subStartedAt;
    const totalLatencyMs = Date.now() - startedAt;
    emit("subtask_done", {
      id: "t1",
      provider: usedProvider,
      model: usedModel,
      latencyMs: subLatencyMs,
    });
    emit("done", { runId, latencyMs: totalLatencyMs, degraded: false });

    return {
      runId,
      conversationId,
      userId,
      userMessage: message,
      mode: "single",
      plan,
      plannerSource: "vision",
      promptVersions: { vision: "vision.v1" },
      finalAnswer: fullText,
      degraded: false,
      totalLatencyMs,
      status: "done",
      subtasks: [
        {
          localId: "t1",
          title: plan.subtasks[0].title,
          taskType: "general",
          prompt: message.slice(0, 2000),
          dependsOn: [],
          provider: usedProvider,
          model: usedModel,
          output: fullText,
          status: "done",
          error: null,
          tokensIn: finalUsage?.tokensIn ?? null,
          tokensOut: finalUsage?.tokensOut ?? null,
          latencyMs: subLatencyMs,
        },
      ],
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    const subLatencyMs = Date.now() - subStartedAt;
    const totalLatencyMs = Date.now() - startedAt;
    emit("subtask_failed", { id: "t1", error: redact(err.message) });
    emit("error", {
      message:
        "Vision services are busy right now. Please try again in a moment.",
    });
    return {
      runId,
      conversationId,
      userId,
      userMessage: message,
      mode: "single",
      plan,
      plannerSource: "vision",
      promptVersions: { vision: "vision.v1" },
      finalAnswer: null,
      degraded: false,
      totalLatencyMs,
      status: "failed",
      subtasks: [
        {
          localId: "t1",
          title: plan.subtasks[0].title,
          taskType: "general",
          prompt: message.slice(0, 2000),
          dependsOn: [],
          provider: usedProvider,
          model: usedModel,
          output: null,
          status: "failed",
          error: redact(err.message),
          tokensIn: null,
          tokensOut: null,
          latencyMs: subLatencyMs,
        },
      ],
    };
  }
}

/**
 * Runs the full Loom AI v2 orchestration pipeline.
 * Routes call ONLY this function; progress is streamed through emit(event, data).
 */
async function runPipeline({
  message,
  conversationId,
  userId,
  history = [],
  attachments = [],
  customInstructions = "",
  modePreference = "auto",
  emit = () => {},
  signal,
}) {
  const env = validateEnv();
  const runId = crypto.randomUUID();
  const startedAt = Date.now();

  emit("run_started", { runId, conversationId });

  if (attachments.some((a) => a.kind === "image" && a.dataUrl)) {
    return runVisionPath({
      runId,
      conversationId,
      userId,
      message,
      history,
      attachments,
      startedAt,
      env,
      emit,
      signal,
    });
  }

  const wantsPdfArtifact = isPdfCreationRequest(message);
  const requestedPdfPages = wantsPdfArtifact
    ? parseRequestedPdfPages(message)
    : null;

  let planResult;
  if (wantsPdfArtifact) {
    const useSummarize = attachments.length > 0 || history.length > 0;
    const pageRule =
      requestedPdfPages === 1
        ? "IMPORTANT: Keep total length tightly concise (~320-400 words max) so it fits comfortably on ONE single A4 page."
        : requestedPdfPages && requestedPdfPages > 1
          ? `IMPORTANT: Target approximately ${requestedPdfPages} A4 pages cleanly.`
          : "";
    const pdfDirective = [
      message.slice(0, 1200),
      "",
      `${pageRule ? `${pageRule} ` : ""}Output ONLY the clean, well-structured Markdown content that should appear inside the PDF document itself (title heading, concise sections, bullet points). Include every section completely without cutting off mid-sentence. Do NOT output Python, ReportLab, FPDF scripts, code snippets, or instructions on how to create a PDF — Loom automatically compiles the downloadable PDF file from your Markdown output. Use the complete summary or details from <conversation_history> and <attachment> directly.`,
    ].join("\n");

    planResult = {
      plan: {
        mode: "single",
        subtasks: [
          {
            id: "t1",
            title: "Drafting PDF document",
            task_type: useSummarize ? "summarize_rewrite" : "writing",
            prompt: pdfDirective.slice(0, 2000),
            depends_on: [],
          },
        ],
      },
      plannerSource: "pdf_intent",
      promptVersion: null,
      latencyMs: Date.now() - startedAt,
    };
  } else if (
    env.CLASSIFIER_ENABLED &&
    attachments.length === 0 &&
    modePreference !== "multi"
  ) {
    const classified = await classifyPrompt(message);
    if (
      classified &&
      classified.label !== "multi" &&
      classified.confidence >= env.CLASSIFIER_TAU
    ) {
      planResult = {
        plan: {
          mode: "single",
          subtasks: [
            {
              id: "t1",
              title: `Handle ${classified.label.replace("_", " ")}`,
              task_type: classified.label,
              prompt: String(message).slice(0, 2000),
              depends_on: [],
            },
          ],
        },
        plannerSource: "classifier",
        promptVersion: null,
        latencyMs: Date.now() - startedAt,
      };
    }
  }

  if (
    !planResult &&
    attachments.length === 0 &&
    modePreference !== "multi" &&
    shouldSkipPlannerForShortMessage(message)
  ) {
    const taskType = detectShortTaskType(message);
    planResult = {
      plan: {
        mode: "single",
        subtasks: [
          {
            id: "t1",
            title: "Direct response",
            task_type: taskType,
            prompt: String(message).trim(),
            depends_on: [],
          },
        ],
      },
      plannerSource: "shortcut",
      promptVersion: null,
      latencyMs: Date.now() - startedAt,
    };
  }

  if (!planResult) {
    planResult = await createPlan({
      message: buildPlannerMessageWithAttachments(message, attachments),
      history,
      maxSubtasks: modePreference === "single" ? 1 : env.MAX_SUBTASKS,
      modePreference,
      signal,
    });
    if (modePreference === "single" && planResult.plan.mode !== "single") {
      planResult.plan = {
        mode: "single",
        subtasks: [{ ...planResult.plan.subtasks[0], depends_on: [] }],
      };
    }
  }

  const { plan, plannerSource } = planResult;
  const promptVersions = {
    planner: planResult.promptVersion || null,
  };

  emit("plan", {
    mode: plan.mode,
    subtasks: plan.subtasks.map((s) => ({
      id: s.id,
      title: s.title,
      task_type: s.task_type,
      depends_on: s.depends_on || [],
    })),
  });

  if (plan.mode === "single") {
    const task = plan.subtasks[0];
    const promptVersion =
      SPECIALIST_PROMPTS[task.task_type]?.VERSION || `${task.task_type}.v1`;
    promptVersions[task.task_type] = promptVersion;

    const expected = pickExpectedCandidate(task.task_type);
    emit("subtask_started", {
      id: task.id,
      provider: expected.provider,
      model: expected.model,
    });

    const subStartedAt = Date.now();
    let fullText = "";
    let finalUsage = null;
    let usedProvider = null;
    let usedModel = null;

    try {
      const specRes = await runSpecialist({
        subtask: task,
        upstreamOutputs: [],
        attachments,
        history,
        customInstructions,
        stream: true,
        timeoutMs: env.SUBTASK_TIMEOUT_MS,
        signal,
      });

      usedProvider = specRes.provider;
      usedModel = specRes.model;

      try {
        for await (const chunk of specRes.stream) {
          if (chunk.text) {
            fullText += chunk.text;
            emit("token", { text: chunk.text });
          }
          if (chunk.usage) finalUsage = chunk.usage;
        }
      } finally {
        specRes.cleanup?.();
      }

      if (!fullText.trim()) {
        throw new Error("Specialist returned an empty response");
      }

      const subLatencyMs = Date.now() - subStartedAt;
      let artifacts = [];
      if (wantsPdfArtifact) {
        emit("status_phase", { label: "Building downloadable PDF..." });
        try {
          const pdfArtifact = await generatePdfArtifact({
            titleFallback:
              attachments[0]?.name?.replace(/\.[^.]+$/, "") || "Loom Summary",
            markdown: fullText,
            onePage: requestedPdfPages === 1,
            targetPages: requestedPdfPages,
          });
          artifacts = [pdfArtifact];
          emit("artifact", { file: pdfArtifact });
        } catch {
          artifacts = [];
        }
      }

      const totalLatencyMs = Date.now() - startedAt;

      emit("subtask_done", {
        id: task.id,
        provider: usedProvider,
        model: usedModel,
        latencyMs: subLatencyMs,
      });
      emit("done", {
        runId,
        latencyMs: totalLatencyMs,
        degraded: false,
      });

      return {
        runId,
        conversationId,
        userId,
        userMessage: message,
        mode: "single",
        plan,
        plannerSource,
        promptVersions,
        finalAnswer: fullText,
        artifacts,
        degraded: false,
        totalLatencyMs,
        status: "done",
        subtasks: [
          {
            localId: task.id,
            title: task.title,
            taskType: task.task_type,
            prompt: task.prompt,
            dependsOn: [],
            provider: usedProvider,
            model: usedModel,
            output: fullText,
            status: "done",
            error: null,
            tokensIn: finalUsage?.tokensIn ?? null,
            tokensOut: finalUsage?.tokensOut ?? null,
            latencyMs: subLatencyMs,
          },
        ],
      };
    } catch (err) {
      if (signal?.aborted) throw err;

      const subLatencyMs = Date.now() - subStartedAt;
      if (fullText.trim().length > 20) {
        let artifacts = [];
        if (wantsPdfArtifact) {
          emit("status_phase", { label: "Building downloadable PDF..." });
          try {
            const pdfArtifact = await generatePdfArtifact({
              titleFallback:
                attachments[0]?.name?.replace(/\.[^.]+$/, "") || "Loom Summary",
              markdown: fullText,
              onePage: /\b(one|1)[- ]?page\b/i.test(message),
            });
            artifacts = [pdfArtifact];
            emit("artifact", { file: pdfArtifact });
          } catch {
            artifacts = [];
          }
        }

        const totalLatencyMs = Date.now() - startedAt;
        emit("subtask_done", {
          id: task.id,
          provider: usedProvider,
          model: usedModel,
          latencyMs: subLatencyMs,
        });
        emit("done", {
          runId,
          latencyMs: totalLatencyMs,
          degraded: true,
        });

        return {
          runId,
          conversationId,
          userId,
          userMessage: message,
          mode: "single",
          plan,
          plannerSource,
          promptVersions,
          finalAnswer: fullText,
          artifacts,
          degraded: true,
          totalLatencyMs,
          status: "degraded",
          subtasks: [
            {
              localId: task.id,
              title: task.title,
              taskType: task.task_type,
              prompt: task.prompt,
              dependsOn: [],
              provider: usedProvider,
              model: usedModel,
              output: fullText,
              status: "done",
              error: redact(err.message),
              tokensIn: finalUsage?.tokensIn ?? null,
              tokensOut: finalUsage?.tokensOut ?? null,
              latencyMs: subLatencyMs,
            },
          ],
        };
      }

      const totalLatencyMs = Date.now() - startedAt;
      const safeErr = redact(err.message);
      emit("subtask_failed", { id: task.id, error: safeErr });
      emit("error", {
        message:
          "The AI services are busy or unavailable right now. Please try again in a moment.",
      });

      return {
        runId,
        conversationId,
        userId,
        userMessage: message,
        mode: "single",
        plan,
        plannerSource,
        promptVersions,
        finalAnswer: null,
        degraded: false,
        totalLatencyMs,
        status: "failed",
        subtasks: [
          {
            localId: task.id,
            title: task.title,
            taskType: task.task_type,
            prompt: task.prompt,
            dependsOn: [],
            provider: usedProvider,
            model: usedModel,
            output: null,
            status: "failed",
            error: safeErr,
            tokensIn: null,
            tokensOut: null,
            latencyMs: subLatencyMs,
          },
        ],
      };
    }
  }

  const dispatchDeadlineAt =
    startedAt + Math.max(5000, env.RUN_TIMEOUT_MS - env.MERGE_BUDGET_MS);
  const subtaskResults = await dispatchWaves({
    subtasks: plan.subtasks,
    attachments,
    history,
    customInstructions,
    emit,
    subtaskTimeoutMs: env.SUBTASK_TIMEOUT_MS,
    dispatchDeadlineAt,
    signal,
  });

  for (const r of subtaskResults) {
    promptVersions[r.taskType] = r.promptVersion;
  }

  const succeededCount = subtaskResults.filter(
    (r) => r.status === "done" && r.output,
  ).length;
  if (succeededCount === 0) {
    const totalLatencyMs = Date.now() - startedAt;
    emit("error", {
      message:
        "All AI services failed to complete this request. Please try again in a moment.",
    });
    return {
      runId,
      conversationId,
      userId,
      userMessage: message,
      mode: "multi",
      plan,
      plannerSource,
      promptVersions,
      finalAnswer: null,
      degraded: false,
      totalLatencyMs,
      status: "failed",
      subtasks: subtaskResults,
    };
  }

  emit("merge_started", {});

  const mergeResult = await mergeResults({
    message,
    plan,
    results: subtaskResults,
    history,
    customInstructions,
    emitToken: (text) => emit("token", { text }),
    timeoutMs: env.MERGE_BUDGET_MS,
    signal,
  });

  promptVersions.merger = mergeResult.promptVersion;
  const totalLatencyMs = Date.now() - startedAt;

  emit("done", {
    runId,
    latencyMs: totalLatencyMs,
    degraded: mergeResult.degraded,
  });

  return {
    runId,
    conversationId,
    userId,
    userMessage: message,
    mode: "multi",
    plan,
    plannerSource,
    promptVersions,
    finalAnswer: mergeResult.text,
    degraded: mergeResult.degraded,
    totalLatencyMs,
    status: mergeResult.degraded ? "degraded" : "done",
    subtasks: subtaskResults,
  };
}

module.exports = { runPipeline };
