const crypto = require("crypto");
const { getDb } = require("../db/db");

const TRIVIAL_GREETING_RE =
  /^(hi|hii+|hello|hey|yo|sup|ok|okay|thanks|thank you|bye|gm|good morning|good evening)[!?. ]*$/i;
const GENERIC_FILE_PROMPT_RE =
  /^(?:please\s+)?(?:analyze|summarise|summarize|read|review|explain|check|inspect|parse|convert|create\s+a?\s*pdf(?:\s+of)?)\s+(?:the\s+)?(?:attached\s+files?(?:\s*:\s*.+)?|(?:this|these)\s*(?:files?|documents?|pdfs?|images?)?[!?. ]*)$/i;

function formatTitleFromFiles(attachments = []) {
  const names = (attachments || [])
    .map((a) => String(a?.name || "").trim())
    .filter(Boolean);
  if (names.length === 0) return null;
  const joined =
    names.length === 1 ? names[0] : `${names[0]} (+${names.length - 1} more)`;
  return joined.length > 48 ? `${joined.slice(0, 48)}...` : joined;
}

function makeTitleFromMessage(message, attachments = []) {
  const cleaned = String(message || "")
    .replace(/\s+/g, " ")
    .trim();

  if (
    Array.isArray(attachments) &&
    attachments.length > 0 &&
    (!cleaned || GENERIC_FILE_PROMPT_RE.test(cleaned))
  ) {
    return formatTitleFromFiles(attachments) || "New Chat";
  }

  const attachedMatch = cleaned.match(
    /^please analyze the attached file\(s\):\s*(.+)$/i,
  );
  if (attachedMatch) {
    const rawNames = attachedMatch[1].trim();
    return rawNames.length > 48 ? `${rawNames.slice(0, 48)}...` : rawNames;
  }

  if (!cleaned || TRIVIAL_GREETING_RE.test(cleaned)) {
    return "New Chat";
  }

  const stripped = cleaned
    .replace(/^(?:please|can you|could you|would you)\s+/i, "")
    .trim();
  const candidate = stripped || cleaned;
  const normalized = candidate.charAt(0).toUpperCase() + candidate.slice(1);
  return normalized.length > 48 ? `${normalized.slice(0, 48)}...` : normalized;
}

async function createConversation(sessionId, title = "New Chat") {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.query(
    "INSERT INTO conversations (id, session_id, title, created_at, updated_at) VALUES ($1, $2, $3, $4, $5)",
    [id, sessionId, title, now, now],
  );
  return { id, session_id: sessionId, title, created_at: now, updated_at: now };
}

async function listConversations(sessionId) {
  const db = getDb();
  const res = await db.query(
    `SELECT c.id, c.session_id, c.title, COALESCE(c.pinned, 0) AS pinned, c.created_at, c.updated_at,
      (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message
     FROM conversations c
     WHERE c.session_id = $1
     ORDER BY COALESCE(c.pinned, 0) DESC, c.updated_at DESC`,
    [sessionId],
  );
  return res.rows;
}

async function listConversationsPaged(
  sessionId,
  { limit = 20, offset = 0 } = {},
) {
  const db = getDb();
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const totalRes = await db.query(
    "SELECT COUNT(*)::int AS cnt FROM conversations WHERE session_id = $1",
    [sessionId],
  );
  const total = Number(totalRes.rows[0]?.cnt || 0);
  const listRes = await db.query(
    `SELECT c.id, c.session_id, c.title, COALESCE(c.pinned, 0) AS pinned, c.created_at, c.updated_at,
      (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message
     FROM conversations c
     WHERE c.session_id = $1
     ORDER BY COALESCE(c.pinned, 0) DESC, c.updated_at DESC
     LIMIT $2 OFFSET $3`,
    [sessionId, safeLimit, safeOffset],
  );
  const conversations = listRes.rows;

  return {
    conversations,
    total,
    hasMore: safeOffset + conversations.length < total,
  };
}

async function getConversation(id, sessionId) {
  const db = getDb();
  const convRes = await db.query(
    "SELECT * FROM conversations WHERE id = $1 AND session_id = $2",
    [id, sessionId],
  );
  const conversation = convRes.rows[0];
  if (!conversation) return null;

  const msgRes = await db.query(
    `SELECT m.*,
      r.mode AS run_mode,
      r.degraded AS run_degraded,
      r.total_latency_ms AS run_latency_ms,
      r.status AS run_status,
      (SELECT COUNT(*)::int FROM subtasks s WHERE s.run_id = m.run_id) AS subtask_count,
      (SELECT f.rating FROM feedback f WHERE f.run_id = m.run_id AND f.subtask_id IS NULL ORDER BY f.created_at DESC LIMIT 1) AS rating
     FROM messages m
     LEFT JOIN runs r ON r.id = m.run_id
     WHERE m.conversation_id = $1
     ORDER BY m.created_at ASC`,
    [id],
  );

  const messages = msgRes.rows.map((m) => ({
    ...m,
    attachments: m.attachments_json ? JSON.parse(m.attachments_json) : [],
  }));

  const runsRes = await db.query(
    "SELECT id, mode, planner_source, degraded, total_latency_ms, status, created_at FROM runs WHERE conversation_id = $1 ORDER BY created_at ASC",
    [id],
  );

  return { conversation, messages, runs: runsRes.rows };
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

async function getRecentHistory(conversationId, limit = 6) {
  const db = getDb();
  const res = await db.query(
    "SELECT role, content, attachments_json FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT $2",
    [conversationId, limit],
  );
  return res.rows.reverse().map((r) => ({
    role: r.role,
    content: r.content,
    attachments: parseAttachments(r.attachments_json),
  }));
}

async function getHistoryBeforeLastUserMessage(conversationId, limit = 6) {
  const db = getDb();
  const lastRes = await db.query(
    "SELECT id, created_at FROM messages WHERE conversation_id = $1 AND role = 'user' ORDER BY created_at DESC LIMIT 1",
    [conversationId],
  );
  const lastUser = lastRes.rows[0];
  if (!lastUser) return [];

  const res = await db.query(
    "SELECT role, content, attachments_json FROM messages WHERE conversation_id = $1 AND created_at < $2 ORDER BY created_at DESC LIMIT $3",
    [conversationId, lastUser.created_at, limit],
  );
  return res.rows.reverse().map((r) => ({
    role: r.role,
    content: r.content,
    attachments: parseAttachments(r.attachments_json),
  }));
}

async function getLatestConversationAttachments(conversationId) {
  const db = getDb();
  const res = await db.query(
    "SELECT attachments_json FROM messages WHERE conversation_id = $1 AND role = 'user' AND attachments_json IS NOT NULL ORDER BY created_at DESC LIMIT 5",
    [conversationId],
  );

  const seen = new Set();
  const collected = [];
  for (const row of res.rows) {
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

async function removeTrailingAssistantAfterLastUser(conversationId) {
  const db = getDb();
  const lastRes = await db.query(
    "SELECT id, created_at FROM messages WHERE conversation_id = $1 AND role = 'user' ORDER BY created_at DESC LIMIT 1",
    [conversationId],
  );
  const lastUser = lastRes.rows[0];
  if (!lastUser) return;

  await db.query(
    "DELETE FROM messages WHERE conversation_id = $1 AND role = 'assistant' AND created_at >= $2",
    [conversationId, lastUser.created_at],
  );
}

async function truncateConversationFromMessage(conversationId, messageId) {
  const db = getDb();
  const targetRes = await db.query(
    "SELECT id, created_at FROM messages WHERE id = $1 AND conversation_id = $2",
    [messageId, conversationId],
  );
  const target = targetRes.rows[0];
  if (!target) return false;

  await db.query(
    "DELETE FROM messages WHERE conversation_id = $1 AND created_at >= $2",
    [conversationId, target.created_at],
  );
  return true;
}

async function addMessage({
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

  await db.withTransaction(async (client) => {
    await client.query(
      "INSERT INTO messages (id, conversation_id, role, content, attachments_json, run_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [id, conversationId, role, content, attachmentsJson, runId, now],
    );

    if (role === "user") {
      const convRes = await client.query(
        "SELECT title FROM conversations WHERE id = $1",
        [conversationId],
      );
      const conv = convRes.rows[0];
      if (conv && (!conv.title || conv.title === "New Chat")) {
        const nextTitle = makeTitleFromMessage(content, attachments || []);
        if (nextTitle !== "New Chat") {
          await client.query(
            "UPDATE conversations SET title = $1, updated_at = $2 WHERE id = $3",
            [nextTitle, now, conversationId],
          );
          return;
        }
      }
    }

    await client.query(
      "UPDATE conversations SET updated_at = $1 WHERE id = $2",
      [now, conversationId],
    );
  });

  return {
    id,
    conversation_id: conversationId,
    role,
    content,
    run_id: runId,
    created_at: now,
  };
}

async function updateConversation(id, sessionId, { title, pinned }) {
  const db = getDb();
  const existingRes = await db.query(
    "SELECT * FROM conversations WHERE id = $1 AND session_id = $2",
    [id, sessionId],
  );
  const existing = existingRes.rows[0];
  if (!existing) return null;

  const now = new Date().toISOString();
  const nextTitle = title != null ? title.trim() : existing.title;
  const nextPinned = pinned != null ? (pinned ? 1 : 0) : existing.pinned || 0;

  const updated = await db.query(
    "UPDATE conversations SET title = $1, pinned = $2, updated_at = $3 WHERE id = $4 AND session_id = $5 RETURNING *",
    [nextTitle, nextPinned, now, id, sessionId],
  );
  return updated.rows[0];
}

async function renameConversation(id, sessionId, title) {
  return updateConversation(id, sessionId, { title });
}

async function deleteConversation(id, sessionId) {
  const db = getDb();
  const existingRes = await db.query(
    "SELECT id FROM conversations WHERE id = $1 AND session_id = $2",
    [id, sessionId],
  );
  if (!existingRes.rows[0]) return false;

  await db.withTransaction(async (client) => {
    const runRes = await client.query(
      "SELECT id FROM runs WHERE conversation_id = $1",
      [id],
    );
    for (const r of runRes.rows) {
      await client.query("DELETE FROM feedback WHERE run_id = $1", [r.id]);
      await client.query("DELETE FROM subtasks WHERE run_id = $1", [r.id]);
    }
    await client.query("DELETE FROM runs WHERE conversation_id = $1", [id]);
    await client.query("DELETE FROM messages WHERE conversation_id = $1", [id]);
    await client.query("DELETE FROM conversations WHERE id = $1", [id]);
  });

  return true;
}

module.exports = {
  makeTitleFromMessage,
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
