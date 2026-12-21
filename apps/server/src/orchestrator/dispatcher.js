const { runSpecialist } = require("./specialist");
const { getRoleConfig } = require("../providers/registry");
const { limiter } = require("../providers/limiter");

/**
 * Computes topological dependency waves so independent subtasks execute together.
 */
function computeWaves(subtasks) {
  const levelById = new Map();
  const byId = new Map(subtasks.map((s) => [s.id, s]));

  function getLevel(id) {
    if (levelById.has(id)) return levelById.get(id);
    const task = byId.get(id);
    const deps = task?.depends_on || [];
    const level =
      deps.length === 0
        ? 0
        : 1 + Math.max(...deps.map((depId) => getLevel(depId)));
    levelById.set(id, level);
    return level;
  }

  for (const task of subtasks) {
    getLevel(task.id);
  }

  const maxLevel = Math.max(0, ...levelById.values());
  const waves = Array.from({ length: maxLevel + 1 }, () => []);
  for (const task of subtasks) {
    waves[levelById.get(task.id)].push(task);
  }
  return waves.filter((w) => w.length > 0);
}

function getExpectedCandidate(taskType) {
  try {
    const cfg = getRoleConfig("specialist", taskType);
    const candidate =
      cfg.chain.find((c) => limiter.canUse(c.provider).ok) || cfg.chain[0];
    return candidate || { provider: null, model: null };
  } catch {
    return { provider: null, model: null };
  }
}

/**
 * Runs subtasks in parallel topological waves, respecting per-subtask and total dispatch deadlines.
 */
async function dispatchWaves({
  subtasks,
  attachments = [],
  history = [],
  customInstructions = "",
  emit = () => {},
  subtaskTimeoutMs = 20000,
  dispatchDeadlineAt = Date.now() + 30000,
  signal,
}) {
  const waves = computeWaves(subtasks);
  const resultsById = new Map();

  for (const wave of waves) {
    if (signal?.aborted) {
      throw signal.reason || new Error("Aborted");
    }

    const remainingBudgetMs = dispatchDeadlineAt - Date.now();
    if (remainingBudgetMs <= 0) {
      for (const task of wave) {
        const timedOutResult = {
          localId: task.id,
          title: task.title,
          taskType: task.task_type,
          prompt: task.prompt,
          dependsOn: task.depends_on || [],
          provider: null,
          model: null,
          output: null,
          status: "timed_out",
          error: "Run dispatch deadline reached before subtask started",
          tokensIn: null,
          tokensOut: null,
          latencyMs: 0,
          promptVersion: `${task.task_type}.v1`,
          startedAt: Date.now(),
          finishedAt: Date.now(),
        };
        resultsById.set(task.id, timedOutResult);
        emit("subtask_failed", { id: task.id, error: timedOutResult.error });
      }
      continue;
    }

    const effectiveTimeoutMs = Math.min(subtaskTimeoutMs, remainingBudgetMs);

    const settled = await Promise.allSettled(
      wave.map(async (task) => {
        const expected = getExpectedCandidate(task.task_type);
        emit("subtask_started", {
          id: task.id,
          provider: expected.provider,
          model: expected.model,
        });

        const upstreamOutputs = (task.depends_on || [])
          .map((depId) => resultsById.get(depId))
          .filter((res) => res && res.status === "done" && res.output)
          .map((res) => ({ id: res.localId, output: res.output }));

        const result = await runSpecialist({
          subtask: task,
          upstreamOutputs,
          attachments,
          history,
          customInstructions,
          stream: false,
          timeoutMs: effectiveTimeoutMs,
          signal,
        });

        resultsById.set(task.id, result);
        if (result.status === "done") {
          emit("subtask_done", {
            id: task.id,
            provider: result.provider,
            model: result.model,
            latencyMs: result.latencyMs,
          });
        } else {
          emit("subtask_failed", {
            id: task.id,
            error: result.error || "Subtask failed",
          });
        }
        return result;
      }),
    );

    // Re-throw parent abort if all/any rejected due to client disconnect
    for (const outcome of settled) {
      if (outcome.status === "rejected" && signal?.aborted) {
        throw outcome.reason;
      }
    }
  }

  return subtasks.map((t) => resultsById.get(t.id));
}

module.exports = {
  computeWaves,
  dispatchWaves,
};
