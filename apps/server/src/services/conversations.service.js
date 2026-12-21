const crypto = require("crypto");
const { getDb } = require("../db/db");

function makeTitleFromMessage(message) {
  const cleaned = String(message || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "New Chat";
  return cleaned.length > 48 ? `${cleaned.slice(0, 48)}...` : cleaned;
}

function createConversation(sessionId, title = "New Chat") {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO conversations (id, session_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  ).run(id, sessionId, title, now, now);
  return { id, session_id: sessionId, title, created_at: now, updated_at: now };
}

function listConversations(sessionId) {
  const db = getDb();
  return db
    .prepare(
      `SELECT c.id, c.session_id, c.title, COALESCE(c.pinned, 0) AS pinned, c.created_at, c.updated_at,
        (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message
       FROM conversations c
       WHERE c.session_id = ?
       ORDER BY COALESCE(c.pinned, 0) DESC, c.updated_at DESC`,
    )
    .all(sessionId);
}

function listConversationsPaged(sessionId, { limit = 20, offset = 0 } = {}) {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const totalRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM conversations WHERE session_id = ?")
    .get(sessionId);
  const total = Number(totalRow?.cnt || 0);
  const conversations = db
    .prepare(
      `SELECT c.id, c.session_id, c.title, COALESCE(c.pinned, 0) AS pinned, c.created_at, c.updated_at,
        (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message
       FROM conversations c
       WHERE c.session_id = ?
       ORDER BY COALESCE(c.pinned, 0) DESC, c.updated_at DESC
       LIMIT ? OFFSET ?`,
    )
    .all(sessionId, safeLimit, safeOffset);

  return {
    conversations,
    total,
    hasMore: safeOffset + conversations.length < total,
  };
}

function getConversation(id, sessionId) {
  const db = getDb();
  const conversation = db
    .prepare("SELECT * FROM conversations WHERE id = ? AND session_id = ?")
    .get(id, sessionId);
  if (!conversation) return null;

  const messages = db
    .prepare(
      `SELECT m.*,
        r.mode AS run_mode,
        r.degraded AS run_degraded,
        r.total_latency_ms AS run_latency_ms,
        r.status AS run_status,
        (SELECT COUNT(*) FROM subtasks s WHERE s.run_id = m.run_id) AS subtask_count,
        (SELECT f.rating FROM feedback f WHERE f.run_id = m.run_id AND f.subtask_id IS NULL ORDER BY f.created_at DESC LIMIT 1) AS rating
       FROM messages m
       LEFT JOIN runs r ON r.id = m.run_id
       WHERE m.conversation_id = ?
       ORDER BY m.created_at ASC`,
    )
    .all(id)
    .map((m) => ({
      ...m,
      attachments: m.attachments_json ? JSON.parse(m.attachments_json) : [],
    }));

  const runs = db
    .prepare(
      "SELECT id, mode, planner_source, degraded, total_latency_ms, status, created_at FROM runs WHERE conversation_id = ? ORDER BY created_at ASC",
    )
    .all(id);

  return { conversation, messages, runs };
}

function parseAttachments(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getRecentHistory(conversationId, limit = 6) {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT role, content, attachments_json FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?",
    )
    .all(conversationId, limit);
  return rows.reverse().map((r) => ({
    role: r.role,
    content: r.content,
    attachments: parseAttachments(r.attachments_json),
  }));
}

function getHistoryBeforeLastUserMessage(conversationId, limit = 6) {
  const db = getDb();
  const lastUser = db
    .prepare(
      "SELECT id, created_at FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY created_at DESC LIMIT 1",
    )
    .get(conversationId);
  if (!lastUser) return [];

  const rows = db
    .prepare(
      "SELECT role, content, attachments_json FROM messages WHERE conversation_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?",
    )
    .all(conversationId, lastUser.created_at, limit);
  return rows.reverse().map((r) => ({
    role: r.role,
    content: r.content,
    attachments: parseAttachments(r.attachments_json),
  }));
}

function getLatestConversationAttachments(conversationId) {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT attachments_json FROM messages WHERE conversation_id = ? AND role = 'user' AND attachments_json IS NOT NULL ORDER BY created_at DESC LIMIT 5",
    )
    .all(conversationId);

  const seen = new Set();
  const collected = [];
  for (const row of rows) {
    for (const att of parseAttachments(row.attachments_json)) {
      const key = `${att.name}:${att.size || 0}`;
      if (!seen.has(key)) {
        seen.add(key);
        collected.push(att);
      }
      if (collected.length >= 5) return collected;
    }
  }
  return collected;
}

function removeTrailingAssistantAfterLastUser(conversationId) {
  const db = getDb();
  const lastUser = db
    .prepare(
      "SELECT id, created_at FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY created_at DESC LIMIT 1",
    )
    .get(conversationId);
  if (!lastUser) return;

  db.prepare(
    "DELETE FROM messages WHERE conversation_id = ? AND role = 'assistant' AND created_at >= ?",
  ).run(conversationId, lastUser.created_at);
}

function truncateConversationFromMessage(conversationId, messageId) {
  const db = getDb();
  const target = db
    .prepare(
      "SELECT id, created_at FROM messages WHERE id = ? AND conversation_id = ?",
    )
    .get(messageId, conversationId);
  if (!target) return false;

  db.prepare(
    "DELETE FROM messages WHERE conversation_id = ? AND created_at >= ?",
  ).run(conversationId, target.created_at);
  return true;
}

function addMessage({
  conversationId,
  role,
  content,
  runId = null,
  attachments = null,
}) {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const attachmentsJson =
    Array.isArray(attachments) && attachments.length > 0
      ? JSON.stringify(attachments)
      : null;

  const tx = db.transaction(() => {
    db.prepare(
      "INSERT INTO messages (id, conversation_id, role, content, attachments_json, run_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(id, conversationId, role, content, attachmentsJson, runId, now);

    if (role === "user") {
      const conv = db
        .prepare("SELECT title FROM conversations WHERE id = ?")
        .get(conversationId);
      if (conv && (!conv.title || conv.title === "New Chat")) {
        db.prepare(
          "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
        ).run(makeTitleFromMessage(content), now, conversationId);
        return;
      }
    }

    db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(
      now,
      conversationId,
    );
  });

  tx();
  return {
    id,
    conversation_id: conversationId,
    role,
    content,
    run_id: runId,
    created_at: now,
  };
}

function updateConversation(id, sessionId, { title, pinned }) {
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM conversations WHERE id = ? AND session_id = ?")
    .get(id, sessionId);
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextTitle = title != null ? title.trim() : existing.title;
  const nextPinned = pinned != null ? (pinned ? 1 : 0) : existing.pinned || 0;

  db.prepare(
    "UPDATE conversations SET title = ?, pinned = ?, updated_at = ? WHERE id = ? AND session_id = ?",
  ).run(nextTitle, nextPinned, now, id, sessionId);
  return db.prepare("SELECT * FROM conversations WHERE id = ?").get(id);
}

function renameConversation(id, sessionId, title) {
  return updateConversation(id, sessionId, { title });
}

function deleteConversation(id, sessionId) {
  const db = getDb();
  const existing = db
    .prepare("SELECT id FROM conversations WHERE id = ? AND session_id = ?")
    .get(id, sessionId);
  if (!existing) return false;

  const tx = db.transaction(() => {
    const runIds = db
      .prepare("SELECT id FROM runs WHERE conversation_id = ?")
      .all(id)
      .map((r) => r.id);
    for (const runId of runIds) {
      db.prepare("DELETE FROM feedback WHERE run_id = ?").run(runId);
      db.prepare("DELETE FROM subtasks WHERE run_id = ?").run(runId);
    }
    db.prepare("DELETE FROM runs WHERE conversation_id = ?").run(id);
    db.prepare("DELETE FROM messages WHERE conversation_id = ?").run(id);
    db.prepare("DELETE FROM conversations WHERE id = ?").run(id);
  });

  tx();
  return true;
}

module.exports = {
  createConversation,
  listConversations,
  listConversationsPaged,
  getConversation,
  getRecentHistory,
  getHistoryBeforeLastUserMessage,
  getLatestConversationAttachments,
  removeTrailingAssistantAfterLastUser,
  truncateConversationFromMessage,
  addMessage,
  updateConversation,
  renameConversation,
  deleteConversation,
};
