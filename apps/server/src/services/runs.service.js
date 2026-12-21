const crypto = require("crypto");
const { getDb } = require("../db/db");

function saveRun(runData) {
  const db = getDb();
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO runs (
        id, conversation_id, user_message, mode, plan_json, planner_source,
        prompt_versions, final_answer, degraded, total_latency_ms, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      runData.runId,
      runData.conversationId,
      runData.userMessage,
      runData.mode,
      JSON.stringify(runData.plan || {}),
      runData.plannerSource || "llm",
      JSON.stringify(runData.promptVersions || {}),
      runData.finalAnswer || "",
      runData.degraded ? 1 : 0,
      runData.totalLatencyMs ?? 0,
      runData.status || "done",
      now,
    );

    const insertSubtask = db.prepare(
      `INSERT INTO subtasks (
        id, run_id, local_id, task_type, prompt, depends_on,
        provider, model, output, status, error, tokens_in, tokens_out, latency_ms, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const s of runData.subtasks || []) {
      insertSubtask.run(
        crypto.randomUUID(),
        runData.runId,
        s.localId,
        s.taskType,
        s.prompt,
        JSON.stringify(s.dependsOn || []),
        s.provider || null,
        s.model || null,
        s.output || null,
        s.status || "done",
        s.error || null,
        s.tokensIn ?? null,
        s.tokensOut ?? null,
        s.latencyMs ?? 0,
        now,
      );
    }
  });

  tx();
}

function getRunTrace(runId, sessionId) {
  const db = getDb();
  const run = db
    .prepare(
      `SELECT r.* FROM runs r
       JOIN conversations c ON c.id = r.conversation_id
       WHERE r.id = ? AND c.session_id = ?`,
    )
    .get(runId, sessionId);

  if (!run) return null;

  const subtasks = db
    .prepare("SELECT * FROM subtasks WHERE run_id = ? ORDER BY rowid ASC")
    .all(runId)
    .map((row) => ({
      ...row,
      depends_on: row.depends_on ? JSON.parse(row.depends_on) : [],
    }));

  const feedback = db
    .prepare("SELECT * FROM feedback WHERE run_id = ? ORDER BY created_at DESC")
    .all(runId);

  return {
    ...run,
    plan: run.plan_json ? JSON.parse(run.plan_json) : null,
    prompt_versions: run.prompt_versions ? JSON.parse(run.prompt_versions) : {},
    degraded: Boolean(run.degraded),
    subtasks,
    feedback,
  };
}

module.exports = {
  saveRun,
  getRunTrace,
};
