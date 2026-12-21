const { z } = require("zod");

const TASK_TYPES = [
  "code",
  "reasoning_math",
  "writing",
  "factual_qa",
  "summarize_rewrite",
  "general",
];

const subtaskSchema = z.object({
  id: z.string().trim().min(1, "Subtask id must be non-empty"),
  title: z.string().trim().min(1, "Subtask title must be non-empty").max(120),
  task_type: z.enum(TASK_TYPES),
  prompt: z
    .string()
    .trim()
    .min(1, "Subtask prompt must be non-empty")
    .max(2000, "Subtask prompt exceeds 2000 chars"),
  depends_on: z.array(z.string().trim().min(1)).default([]),
});

function createPlanSchema(maxSubtasks = 5) {
  return z.object({
    mode: z.enum(["single", "multi"]),
    subtasks: z.array(subtaskSchema).min(1).max(maxSubtasks),
    merge_hint: z.string().trim().max(300).optional(),
  });
}

function hasCycle(subtasks) {
  const byId = new Map(subtasks.map((s) => [s.id, s]));
  // 0 = unvisited, 1 = visiting, 2 = visited
  const state = new Map();

  function dfs(id) {
    const cur = state.get(id) || 0;
    if (cur === 1) return true;
    if (cur === 2) return false;
    state.set(id, 1);
    const task = byId.get(id);
    for (const dep of task.depends_on) {
      if (dfs(dep)) return true;
    }
    state.set(id, 2);
    return false;
  }

  for (const task of subtasks) {
    if (dfs(task.id)) return true;
  }
  return false;
}

/**
 * Validates a planner JSON output against Zod schema + DAG constraints.
 * Returns { ok: true, plan } or { ok: false, error }.
 */
function validatePlan(rawPlan, maxSubtasks = 5) {
  const schema = createPlanSchema(maxSubtasks);
  const parsed = schema.safeParse(rawPlan);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
      .join("; ");
    return { ok: false, error: issues };
  }

  const plan = parsed.data;

  if (plan.mode === "single" && plan.subtasks.length !== 1) {
    return { ok: false, error: "single mode must have exactly 1 subtask" };
  }

  const ids = new Set();
  for (const task of plan.subtasks) {
    if (ids.has(task.id)) {
      return { ok: false, error: `Duplicate subtask id: ${task.id}` };
    }
    ids.add(task.id);
  }

  for (const task of plan.subtasks) {
    for (const dep of task.depends_on) {
      if (!ids.has(dep)) {
        return {
          ok: false,
          error: `Subtask ${task.id} depends_on unknown id: ${dep}`,
        };
      }
      if (dep === task.id) {
        return {
          ok: false,
          error: `Subtask ${task.id} cannot depend on itself`,
        };
      }
    }
  }

  if (plan.mode === "single" && plan.subtasks[0].depends_on.length > 0) {
    return { ok: false, error: "single mode subtask cannot have depends_on" };
  }

  if (hasCycle(plan.subtasks)) {
    return { ok: false, error: "Dependency cycle detected in subtasks" };
  }

  return { ok: true, plan };
}

module.exports = {
  TASK_TYPES,
  validatePlan,
  hasCycle,
};
