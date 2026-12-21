const crypto = require("crypto");
const { getDb } = require("../db/db");
const { redact } = require("../utils/redact");

async function saveRun(runData) {
  const db = getDb();
  const now = new Date().toISOString();

  await db.withTransaction(async (client) => {
    await client.query(
      `INSERT INTO runs (
        id, conversation_id, user_message, mode, plan_json, planner_source,
        prompt_versions, final_answer, degraded, total_latency_ms, status, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        runData.runId,
        runData.conversationId,
        redact(runData.userMessage),
        runData.mode,
        JSON.stringify(redact(runData.plan || {})),
        runData.plannerSource || "llm",
        JSON.stringify(runData.promptVersions || {}),
        redact(runData.finalAnswer || ""),
        runData.degraded ? 1 : 0,
        runData.totalLatencyMs ?? 0,
        runData.status || "done",
        now,
      ],
    );

    for (const s of runData.subtasks || []) {
      await client.query(
        `INSERT INTO subtasks (
          id, run_id, local_id, task_type, prompt, depends_on,
          provider, model, output, status, error, tokens_in, tokens_out, latency_ms, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          crypto.randomUUID(),
          runData.runId,
          s.localId,
          s.taskType,
          s.prompt,
          JSON.stringify(s.dependsOn || []),
          s.provider || null,
          s.model || null,
          s.output ? redact(s.output) : null,
          s.status || "done",
          s.error ? redact(s.error) : null,
          s.tokensIn ?? null,
          s.tokensOut ?? null,
          s.latencyMs ?? 0,
          now,
        ],
      );
    }
  });
}

async function getRunTrace(runId, userId) {
  const db = getDb();
  const runRes = await db.query(
    `SELECT r.* FROM runs r
     JOIN conversations c ON c.id = r.conversation_id
     WHERE r.id = $1 AND c.user_id = $2`,
    [runId, userId],
  );
  const run = runRes.rows[0];
  if (!run) return null;

  const subRes = await db.query(
    "SELECT * FROM subtasks WHERE run_id = $1 ORDER BY created_at ASC, local_id ASC",
    [runId],
  );
  const subtasks = subRes.rows.map((row) => ({
    ...row,
    depends_on: row.depends_on ? JSON.parse(row.depends_on) : [],
  }));

  const fbRes = await db.query(
    "SELECT * FROM feedback WHERE run_id = $1 ORDER BY created_at DESC",
    [runId],
  );

  return {
    ...run,
    plan: run.plan_json ? JSON.parse(run.plan_json) : null,
    prompt_versions: run.prompt_versions ? JSON.parse(run.prompt_versions) : {},
    degraded: Boolean(run.degraded),
    subtasks,
    feedback: fbRes.rows,
  };
}

module.exports = {
  saveRun,
  getRunTrace,
};
