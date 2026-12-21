import { getSessionId } from "./session";

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

export function apiUrl(path) {
  return `${API_BASE}${path}`;
}

export async function apiFetch(endpoint, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    "X-Session-Id": getSessionId(),
    ...(options.headers || {}),
  };

  const response = await fetch(apiUrl(endpoint), {
    ...options,
    headers,
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    const msg = payload?.error || `Request failed (HTTP ${response.status})`;
    throw new Error(msg);
  }

  return payload.data;
}

export function listConversations({ limit = 20, offset = 0 } = {}) {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  return apiFetch(`/api/conversations?${params.toString()}`);
}

export function getConversation(id) {
  return apiFetch(`/api/conversations/${encodeURIComponent(id)}`);
}

export function renameConversation(id, title) {
  return apiFetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ title }),
  });
}

export function pinConversation(id, pinned) {
  return apiFetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ pinned: Boolean(pinned) }),
  });
}

export function deleteConversation(id) {
  return apiFetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function getRunTrace(runId) {
  return apiFetch(`/api/runs/${encodeURIComponent(runId)}`);
}

export function submitFeedback({ runId, subtaskId, rating, comment }) {
  return apiFetch("/api/feedback", {
    method: "POST",
    body: JSON.stringify({ runId, subtaskId, rating, comment }),
  });
}

export function getHealth() {
  return apiFetch("/api/health");
}

export async function extractFiles(fileList) {
  const form = new FormData();
  for (const file of fileList) {
    form.append("files", file);
  }
  const response = await fetch(apiUrl("/api/files/extract"), {
    method: "POST",
    headers: {
      "X-Session-Id": getSessionId(),
    },
    body: form,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    throw new Error(
      payload?.error || `File upload failed (HTTP ${response.status})`,
    );
  }
  return payload.data.files || [];
}

export async function generatePdfFile({
  title = "Loom AI Document",
  content,
  onePage = false,
  theme = "violet",
}) {
  const response = await fetch(apiUrl("/api/files/pdf"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Session-Id": getSessionId(),
    },
    body: JSON.stringify({ title, content, onePage, theme }),
  });
  if (!response.ok) {
    const errPayload = await response.json().catch(() => null);
    throw new Error(
      errPayload?.error || `PDF generation failed (HTTP ${response.status})`,
    );
  }
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="([^"]+)"/);
  const pagesHeader = Number(response.headers.get("X-PDF-Pages"));
  return {
    blob,
    filename: match?.[1] || "loom-document.pdf",
    pageCount:
      Number.isFinite(pagesHeader) && pagesHeader > 0 ? pagesHeader : null,
  };
}
