const SESSION_KEY = "loom-session-id";

function generateUuid() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `sess-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function getSessionId() {
  if (typeof window === "undefined") return "ssr-session";
  let id = localStorage.getItem(SESSION_KEY);
  if (!id || id.length < 8) {
    id = generateUuid();
    localStorage.setItem(SESSION_KEY, id);
  }
  return id;
}
