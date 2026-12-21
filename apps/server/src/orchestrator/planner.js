const { callModel } = require("../providers/call-model");
const { repairJson } = require("../utils/json-repair");
const { validatePlan } = require("./plan-schema");
const plannerPrompt = require("../prompts/planner.v1");

function buildFallbackPlan(message, history = []) {
  const recent = history
    .slice(-4)
    .map(
      (m) =>
        `${m.role === "assistant" ? "Assistant" : "User"}: ${String(m.content).slice(0, 400)}`,
    )
    .join("\n");
  const combined = recent
    ? `Recent context:\n${recent}\n\nCurrent request:\n${String(message || "").trim()}`
    : String(message || "").trim();

  return {
    mode: "single",
    subtasks: [
      {
        id: "t1",
        title: "Answer user request",
        task_type: "general",
        prompt: combined.slice(0, 2000) || "Help the user.",
        depends_on: [],
      },
    ],
  };
}

/**
 * Generates and validates a plan for the user message.
 * Retries once on invalid JSON/schema, then falls back to a safe single general task.
 */
async function createPlan({
  message,
  history = [],
  maxSubtasks = 5,
  modePreference = "auto",
  signal,
}) {
  const startedAt = Date.now();
  const baseMessages = plannerPrompt.buildPrompt({
    message,
    history,
    maxSubtasks,
    modePreference,
  });

  let lastValidationError = null;
  let lastRawText = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal?.aborted) throw signal.reason || new Error("Aborted");

    const messages =
      attempt === 0
        ? baseMessages
        : [
            ...baseMessages,
            { role: "assistant", content: lastRawText || "" },
            {
              role: "user",
              content: `Your previous JSON plan was invalid (${lastValidationError}). Fix it and return ONLY valid JSON matching the schema.`,
            },
          ];

    try {
      const response = await callModel({
        role: "planner",
        messages,
        json: true,
        stream: false,
        signal,
      });

      lastRawText = response.text;
      const parsedJson = repairJson(response.text);
      const checked = validatePlan(parsedJson, maxSubtasks);

      if (checked.ok) {
        return {
          plan: checked.plan,
          plannerSource: "llm",
          promptVersion: plannerPrompt.VERSION,
          provider: response.provider,
          model: response.model,
          latencyMs: Date.now() - startedAt,
        };
      }

      lastValidationError = checked.error;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastValidationError = err.message;
    }
  }

  return {
    plan: buildFallbackPlan(message, history),
    plannerSource: "fallback",
    promptVersion: plannerPrompt.VERSION,
    provider: null,
    model: null,
    latencyMs: Date.now() - startedAt,
    fallbackReason: lastValidationError,
  };
}

module.exports = {
  createPlan,
  buildFallbackPlan,
};
