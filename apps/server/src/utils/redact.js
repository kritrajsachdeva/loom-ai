const { AsyncLocalStorage } = require("async_hooks");

const secretStore = new AsyncLocalStorage();

const COMMON_KEY_PATTERNS = [
  /\bgsk_[A-Za-z0-9_-]{8,}/g,
  /\bsk-or-v1-[A-Za-z0-9_-]{8,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bAIza[A-Za-z0-9_-]{12,}/g,
  /\bnvapi-[A-Za-z0-9_-]{12,}/g,
];

const HEADER_SECRET_PATTERNS = [
  /(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi,
  /((?:authorization|x-goog-api-key|x-api-key|api-key|apikey)\s*[:=]\s*["']?)(?:Bearer\s+)?([^\s"',;}{]+)/gi,
];

/**
 * Runs an async/sync function with request-scoped secrets registered for automatic redaction.
 * Secrets never persist beyond the async context.
 */
function withRedactedSecrets(secrets, fn) {
  const existing = secretStore.getStore() || [];
  const merged = Array.from(
    new Set(
      [...existing, ...(Array.isArray(secrets) ? secrets : [secrets])]
        .filter((s) => typeof s === "string" && s.trim().length >= 4)
        .map((s) => s.trim()),
    ),
  );
  return secretStore.run(merged, fn);
}

function getScopedSecrets(extraSecrets = []) {
  const storeSecrets = secretStore.getStore() || [];
  const extras = Array.isArray(extraSecrets) ? extraSecrets : [extraSecrets];
  const unique = new Set();
  for (const s of [...storeSecrets, ...extras]) {
    if (typeof s === "string" && s.trim().length >= 4) {
      unique.add(s.trim());
    }
  }
  return Array.from(unique).sort((a, b) => b.length - a.length);
}

function redactString(str, secrets) {
  let out = String(str);
  for (const secret of secrets) {
    if (out.includes(secret)) {
      out = out.split(secret).join("[REDACTED]");
    }
    // Scrub long echoed prefixes/suffixes (>= 12 chars) if upstream truncated an error body.
    if (secret.length >= 20) {
      const prefix = secret.slice(0, 12);
      const suffix = secret.slice(-12);
      if (out.includes(prefix)) {
        out = out.split(prefix).join("[REDACTED]");
      }
      if (out.includes(suffix)) {
        out = out.split(suffix).join("[REDACTED]");
      }
    }
  }

  for (const re of HEADER_SECRET_PATTERNS) {
    out = out.replace(re, "$1[REDACTED]");
  }
  for (const re of COMMON_KEY_PATTERNS) {
    out = out.replace(re, "[REDACTED]");
  }
  return out;
}

/**
 * Redacts API keys, auth headers, and provider secret patterns from strings, errors, and objects.
 */
function redact(input, extraSecrets = [], _seen = new WeakSet()) {
  if (input === null || input === undefined) return input;
  const secrets = getScopedSecrets(extraSecrets);

  if (typeof input === "string") {
    return redactString(input, secrets);
  }
  if (
    typeof input === "number" ||
    typeof input === "boolean" ||
    typeof input === "bigint"
  ) {
    return input;
  }
  if (input instanceof Error) {
    return redactString(input.message || String(input), secrets);
  }
  if (Array.isArray(input)) {
    if (_seen.has(input)) return "[Circular]";
    _seen.add(input);
    return input.map((item) => redact(item, extraSecrets, _seen));
  }
  if (typeof input === "object") {
    if (_seen.has(input)) return "[Circular]";
    _seen.add(input);
    const copy = {};
    for (const [k, v] of Object.entries(input)) {
      if (
        /^(authorization|api[-_]?key|apikey|x-goog-api-key|x-api-key|secret)$/i.test(
          k,
        ) &&
        typeof v === "string" &&
        v.trim().length > 0
      ) {
        copy[k] = "[REDACTED]";
      } else {
        copy[k] = redact(v, extraSecrets, _seen);
      }
    }
    return copy;
  }
  return redactString(String(input), secrets);
}

module.exports = {
  redact,
  withRedactedSecrets,
};
