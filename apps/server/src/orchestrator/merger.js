const { callModel } = require("../providers/call-model");
const mergerPrompt = require("../prompts/merger.v1");

function buildDegradedAnswer(results = []) {
  const sections = [];
  const missing = [];

  for (const r of results) {
    if (r.status === "done" && r.output) {
      sections.push(`### ${r.title || r.localId}\n\n${r.output.trim()}`);
    } else {
      missing.push(r.title || r.localId);
    }
  }

  if (missing.length > 0) {
    sections.push(
      `> *Note: The following parts could not be completed: ${missing.join(", ")}.*`,
    );
  }

  return sections.join("\n\n");
}

/**
 * Streams a merged final answer from specialist results.
 * Falls back to concatenated degraded output if the merger model fails.
 */
async function mergeResults({
  message,
  plan,
  results = [],
  history = [],
  customInstructions = "",
  emitToken = () => {},
  timeoutMs = 15000,
  signal,
}) {
  const messages = mergerPrompt.buildPrompt({
    message,
    plan,
    results,
    history,
    customInstructions,
  });

  const controller = new AbortController();
  const onParentAbort = () =>
    controller.abort(signal.reason || new Error("Aborted"));
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason || new Error("Aborted"));
    else signal.addEventListener("abort", onParentAbort, { once: true });
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(
          () => controller.abort(new Error("Merger timed out")),
          timeoutMs,
        )
      : null;

  let emittedAny = false;
  let fullText = "";

  try {
    const response = await callModel({
      role: "merger",
      messages,
      json: false,
      stream: true,
      signal: controller.signal,
    });

    for await (const chunk of response.stream) {
      if (chunk.text) {
        emittedAny = true;
        fullText += chunk.text;
        emitToken(chunk.text);
      }
    }

    if (!fullText.trim()) {
      throw new Error("Merger returned empty response");
    }

    return {
      text: fullText,
      degraded: false,
      provider: response.provider,
      model: response.model,
      promptVersion: mergerPrompt.VERSION,
    };
  } catch (err) {
    if (signal?.aborted) throw err;

    // Degraded fallback when merger fails before streaming or returns empty
    const degradedText = buildDegradedAnswer(results);
    const addition = emittedAny ? `\n\n---\n\n${degradedText}` : degradedText;
    emitToken(addition);
    return {
      text: emittedAny ? fullText + addition : degradedText,
      degraded: true,
      provider: null,
      model: null,
      promptVersion: mergerPrompt.VERSION,
      error: err.message,
    };
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener?.("abort", onParentAbort);
  }
}

module.exports = {
  mergeResults,
  buildDegradedAnswer,
};
