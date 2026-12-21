const crypto = require("crypto");
const { getDb } = require("../db/db");

function saveFeedback({
  runId,
  subtaskId = null,
  rating,
  comment = null,
  sessionId,
}) {
  const db = getDb();
  const run = db
    .prepare(
      `SELECT r.id FROM runs r
       JOIN conversations c ON c.id = r.conversation_id
       WHERE r.id = ? AND c.session_id = ?`,
    )
    .get(runId, sessionId);

  if (!run) {
    return null;
  }

  const now = new Date().toISOString();
  const existing = subtaskId
    ? db
        .prepare("SELECT id FROM feedback WHERE run_id = ? AND subtask_id = ?")
        .get(runId, subtaskId)
    : db
        .prepare(
          "SELECT id FROM feedback WHERE run_id = ? AND subtask_id IS NULL",
        )
        .get(runId);

  if (existing) {
    db.prepare(
      "UPDATE feedback SET rating = ?, comment = ?, created_at = ? WHERE id = ?",
    ).run(rating, comment, now, existing.id);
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
  db.prepare(
    "INSERT INTO feedback (id, run_id, subtask_id, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(id, runId, subtaskId, rating, comment, now);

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
