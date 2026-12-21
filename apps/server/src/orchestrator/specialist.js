const { callModel } = require("../providers/call-model");
const { redact } = require("../utils/redact");
const codePrompt = require("../prompts/specialists/code.v1");
const reasoningPrompt = require("../prompts/specialists/reasoning_math.v1");
const writingPrompt = require("../prompts/specialists/writing.v1");
const factualPrompt = require("../prompts/specialists/factual_qa.v1");
const summarizePrompt = require("../prompts/specialists/summarize_rewrite.v1");
const generalPrompt = require("../prompts/specialists/general.v1");

const SPECIALIST_PROMPTS = {
  code: codePrompt,
  reasoning_math: reasoningPrompt,
  writing: writingPrompt,
  factual_qa: factualPrompt,
  summarize_rewrite: summarizePrompt,
  general: generalPrompt,
};

function combineSignals(parentSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort(parentSignal.reason || new Error("Parent aborted"));
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason || new Error("Parent aborted"));
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  let timer = null;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      const err = new Error(`Subtask timed out after ${timeoutMs}ms`);
      err.name = "TimeoutError";
      controller.abort(err);
    }, timeoutMs);
  }

  const cleanup = () => {
    if (timer) clearTimeout(timer);
    parentSignal?.removeEventListener?.("abort", onParentAbort);
  };

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup,
  };
}

/**
 * Executes a single specialist subtask.
 * When stream=false, resolves to a result object even on failure/timeout so siblings continue.
 */
async function runSpecialist({
  subtask,
  upstreamOutputs = [],
  attachments = [],
  history = [],
  customInstructions = "",
  stream = false,
  timeoutMs = 20000,
  signal,
}) {
  const promptModule =
    SPECIALIST_PROMPTS[subtask.task_type] || SPECIALIST_PROMPTS.general;
  const messages = promptModule.buildPrompt({
    prompt: subtask.prompt,
    upstreamOutputs,
    attachments,
    history,
    customInstructions,
  });

  const startedAt = Date.now();
  const {
    signal: combinedSignal,
    didTimeout,
    cleanup,
  } = combineSignals(signal, timeoutMs);

  if (stream) {
    try {
      const response = await callModel({
        role: "specialist",
        taskType: subtask.task_type,
        messages,
        json: false,
        stream: true,
        signal: combinedSignal,
      });
      return {
        ...response,
        promptVersion: promptModule.VERSION,
        startedAt,
        didTimeout,
        cleanup,
      };
    } catch (err) {
      cleanup();
      throw err;
    }
  }

  try {
    const response = await callModel({
      role: "specialist",
      taskType: subtask.task_type,
      messages,
      json: false,
      stream: false,
      signal: combinedSignal,
    });

    return {
      localId: subtask.id,
      title: subtask.title,
      taskType: subtask.task_type,
      prompt: subtask.prompt,
      dependsOn: subtask.depends_on || [],
      provider: response.provider,
      model: response.model,
      output: response.text,
      status: "done",
      error: null,
      tokensIn: response.usage?.tokensIn ?? null,
      tokensOut: response.usage?.tokensOut ?? null,
      latencyMs: response.latencyMs ?? Date.now() - startedAt,
      promptVersion: promptModule.VERSION,
      startedAt,
      finishedAt: Date.now(),
    };
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }

    const timedOut = didTimeout() || err.name === "TimeoutError";
    return {
      localId: subtask.id,
      title: subtask.title,
      taskType: subtask.task_type,
      prompt: subtask.prompt,
      dependsOn: subtask.depends_on || [],
      provider: null,
      model: null,
      output: null,
      status: timedOut ? "timed_out" : "failed",
      error: redact(err.message),
      tokensIn: null,
      tokensOut: null,
      latencyMs: Date.now() - startedAt,
      promptVersion: promptModule.VERSION,
      startedAt,
      finishedAt: Date.now(),
    };
  } finally {
    cleanup();
  }
}

module.exports = {
  runSpecialist,
  SPECIALIST_PROMPTS,
};
