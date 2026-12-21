const crypto = require("crypto");
const { getDb } = require("../db/db");

async function saveFeedback({
  runId,
  subtaskId = null,
  rating,
  comment = null,
  sessionId,
}) {
  const db = getDb();
  const runRes = await db.query(
    `SELECT r.id FROM runs r
     JOIN conversations c ON c.id = r.conversation_id
     WHERE r.id = $1 AND c.session_id = $2`,
    [runId, sessionId],
  );
  if (!runRes.rows[0]) {
    return null;
  }

  const now = new Date().toISOString();
  const existingRes = subtaskId
    ? await db.query(
        "SELECT id FROM feedback WHERE run_id = $1 AND subtask_id = $2",
        [runId, subtaskId],
      )
    : await db.query(
        "SELECT id FROM feedback WHERE run_id = $1 AND subtask_id IS NULL",
        [runId],
      );
  const existing = existingRes.rows[0];

  if (existing) {
    await db.query(
      "UPDATE feedback SET rating = $1, comment = $2, created_at = $3 WHERE id = $4",
      [rating, comment, now, existing.id],
    );
    return {
      id: existing.id,
      run_id: runId,
      subtask_id: subtaskId,
      rating,
      comment,
      created_at: now,
    };
  }

  const id = crypto.randomUUID();
  await db.query(
    "INSERT INTO feedback (id, run_id, subtask_id, rating, comment, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
    [id, runId, subtaskId, rating, comment, now],
  );

  return {
    id,
    run_id: runId,
    subtask_id: subtaskId,
    rating,
    comment,
    created_at: now,
  };
}

module.exports = { saveFeedback };
