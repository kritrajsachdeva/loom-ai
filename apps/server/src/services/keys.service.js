const modelsConfig = require("../config/models.config.json");
const { getDb } = require("../db/db");
const { buildKeyRing, encryptSecret, decryptSecret } = require("../utils/crypto");
const { withRedactedSecrets } = require("../utils/redact");

const SUPPORTED_PROVIDERS = Object.keys(modelsConfig.providers);

function makeHttpError(message, statusCode = 400, code = "KEY_ERROR") {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function assertValidProvider(provider) {
  const normalized = String(provider || "")
    .trim()
    .toLowerCase();
  if (!SUPPORTED_PROVIDERS.includes(normalized)) {
    throw makeHttpError(
      `Unsupported provider "${provider}". Expected one of: ${SUPPORTED_PROVIDERS.join(", ")}.`,
      400,
      "UNSUPPORTED_PROVIDER",
    );
  }
  return normalized;
}

function formatProviderDisplay(provider) {
  if (provider === "openai") return "OpenAI";
  if (provider === "openrouter") return "OpenRouter";
  if (provider === "nvidia") return "NVIDIA";
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

/**
 * Validates a provider key against a cheap metadata/models endpoint.
 * Never logs or throws raw key material.
 */
async function probeProviderKey(
  provider,
  { apiKey, accountId } = {},
  fetchImpl = globalThis.fetch,
) {
  const cleanProvider = assertValidProvider(provider);
  const label = formatProviderDisplay(cleanProvider);
  const cleanKey = String(apiKey || "").trim();
  const cleanAccountId = String(accountId || "").trim();

  if (!cleanKey || cleanKey.length < 6) {
    return {
      ok: false,
      keyStatus: "invalid",
      httpStatus: 400,
      code: "INVALID_KEY",
      message: `Invalid API key for ${label}. Key appears too short or empty.`,
    };
  }

  if (cleanProvider === "cloudflare" && !cleanAccountId) {
    return {
      ok: false,
      keyStatus: "invalid",
      httpStatus: 400,
      code: "MISSING_ACCOUNT_ID",
      message: "Cloudflare requires both an Account ID and an API Token.",
    };
  }

  const cfg = modelsConfig.providers[cleanProvider];
  let url;
  const headers = {};

  if (cleanProvider === "cloudflare") {
    url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cleanAccountId)}/ai/models/search?task=Text%20Generation&per_page=1`;
    headers.Authorization = `Bearer ${cleanKey}`;
  } else if (cleanProvider === "gemini") {
    url = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1";
    headers["x-goog-api-key"] = cleanKey;
  } else {
    url = `${cfg.baseUrl.replace(/\/+$/, "")}/models`;
    headers.Authorization = `Bearer ${cleanKey}`;
  }

  let res;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    return {
      ok: false,
      keyStatus: "unknown",
      httpStatus: 502,
      code: "NETWORK_ERROR",
      message: `Network problem reaching ${label}. Please try again in a moment.`,
    };
  }

  if (res.ok) {
    return { ok: true, keyStatus: "ok", httpStatus: 200 };
  }

  if (res.status === 401 || res.status === 403 || (cleanProvider === "cloudflare" && res.status === 400)) {
    return {
      ok: false,
      keyStatus: "invalid",
      httpStatus: 400,
      code: "INVALID_KEY",
      message:
        cleanProvider === "cloudflare"
          ? "Invalid Cloudflare API Token or Account ID."
          : `Invalid API key for ${label}. Please check your key and try again.`,
    };
  }

  if (res.status === 429) {
    return {
      ok: false,
      keyStatus: "unknown",
      httpStatus: 429,
      code: "QUOTA_EXHAUSTED",
      message: `Quota exhausted for ${label}. Wait for reset or try another key.`,
    };
  }

  return {
    ok: false,
    keyStatus: "unknown",
    httpStatus: 502,
    code: "NETWORK_ERROR",
    message: `Network problem reaching ${label} (HTTP ${res.status}). Please try again.`,
  };
}

function toPublicSummary(row) {
  return {
    provider: row.provider,
    last4: row.last4,
    status: row.status,
    lastCheckedAt: row.last_checked_at || null,
    hasAccountId: Boolean(row.account_id),
  };
}

async function listUserKeys(userId) {
  const db = getDb();
  const { rows } = await db.query(
    `SELECT provider, last4, status, last_checked_at, account_id
     FROM provider_keys
     WHERE user_id = $1
     ORDER BY provider ASC`,
    [userId],
  );
  const byProvider = {};
  for (const row of rows) {
    byProvider[row.provider] = toPublicSummary(row);
  }
  return byProvider;
}

async function saveUserKey(
  userId,
  provider,
  { apiKey, accountId } = {},
  { keyRing, fetchImpl } = {},
) {
  const cleanProvider = assertValidProvider(provider);
  const cleanKey = String(apiKey || "").trim();
  const cleanAccountId = accountId ? String(accountId).trim() : null;

  return withRedactedSecrets([cleanKey], async () => {
    const probe = await probeProviderKey(
      cleanProvider,
      { apiKey: cleanKey, accountId: cleanAccountId },
      fetchImpl,
    );
    if (!probe.ok) {
      throw makeHttpError(probe.message, probe.httpStatus, probe.code);
    }

    const ring = keyRing || buildKeyRing();
    const encrypted = encryptSecret({
      plaintext: cleanKey,
      userId,
      provider: cleanProvider,
      keyRing: ring,
    });
    const last4 = cleanKey.slice(-4);
    const now = new Date().toISOString();
    const db = getDb();

    await db.query(
      `INSERT INTO provider_keys (
        user_id, provider, ciphertext, iv, auth_tag, key_version,
        account_id, last4, status, last_checked_at, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ok', $9, $9, $9)
      ON CONFLICT (user_id, provider) DO UPDATE SET
        ciphertext = EXCLUDED.ciphertext,
        iv = EXCLUDED.iv,
        auth_tag = EXCLUDED.auth_tag,
        key_version = EXCLUDED.key_version,
        account_id = EXCLUDED.account_id,
        last4 = EXCLUDED.last4,
        status = 'ok',
        last_checked_at = EXCLUDED.last_checked_at,
        updated_at = EXCLUDED.updated_at`,
      [
        userId,
        cleanProvider,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.authTag,
        encrypted.keyVersion,
        cleanAccountId,
        last4,
        now,
      ],
    );

    return {
      provider: cleanProvider,
      last4,
      status: "ok",
      lastCheckedAt: now,
      hasAccountId: Boolean(cleanAccountId),
    };
  });
}

async function testUserKey(
  userId,
  provider,
  { keyRing, fetchImpl } = {},
) {
  const cleanProvider = assertValidProvider(provider);
  const db = getDb();
  const { rows } = await db.query(
    `SELECT provider, ciphertext, iv, auth_tag, key_version, account_id, last4
     FROM provider_keys
     WHERE user_id = $1 AND provider = $2`,
    [userId, cleanProvider],
  );
  if (rows.length === 0) {
    throw makeHttpError(
      `No saved key found for ${formatProviderDisplay(cleanProvider)}.`,
      404,
      "KEY_NOT_FOUND",
    );
  }

  const row = rows[0];
  const ring = keyRing || buildKeyRing();
  const plaintext = decryptSecret({
    ciphertext: row.ciphertext,
    iv: row.iv,
    authTag: row.auth_tag,
    keyVersion: row.key_version,
    userId,
    provider: cleanProvider,
    keyRing: ring,
  });

  return withRedactedSecrets([plaintext], async () => {
    const probe = await probeProviderKey(
      cleanProvider,
      { apiKey: plaintext, accountId: row.account_id },
      fetchImpl,
    );
    const now = new Date().toISOString();
    const nextStatus = probe.keyStatus || (probe.ok ? "ok" : "unknown");

    await db.query(
      `UPDATE provider_keys
       SET status = $1, last_checked_at = $2, updated_at = $2
       WHERE user_id = $3 AND provider = $4`,
      [nextStatus, now, userId, cleanProvider],
    );

    return {
      provider: cleanProvider,
      last4: row.last4,
      status: nextStatus,
      lastCheckedAt: now,
      hasAccountId: Boolean(row.account_id),
      ok: probe.ok,
      ...(probe.ok ? {} : { message: probe.message, code: probe.code }),
    };
  });
}

async function deleteUserKey(userId, provider) {
  const cleanProvider = assertValidProvider(provider);
  const db = getDb();
  const result = await db.query(
    `DELETE FROM provider_keys
     WHERE user_id = $1 AND provider = $2
     RETURNING provider`,
    [userId, cleanProvider],
  );
  if (result.rowCount === 0) {
    throw makeHttpError(
      `No saved key found for ${formatProviderDisplay(cleanProvider)}.`,
      404,
      "KEY_NOT_FOUND",
    );
  }
  return { deleted: true, provider: cleanProvider };
}

async function getDecryptedKeyForUser(userId, provider, { keyRing } = {}) {
  const cleanProvider = assertValidProvider(provider);
  const db = getDb();
  const { rows } = await db.query(
    `SELECT ciphertext, iv, auth_tag, key_version, account_id, status
     FROM provider_keys
     WHERE user_id = $1 AND provider = $2`,
    [userId, cleanProvider],
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  const apiKey = decryptSecret({
    ciphertext: row.ciphertext,
    iv: row.iv,
    authTag: row.auth_tag,
    keyVersion: row.key_version,
    userId,
    provider: cleanProvider,
    keyRing: keyRing || buildKeyRing(),
  });
  return {
    apiKey,
    accountId: row.account_id || null,
    status: row.status,
  };
}

async function markKeyStatus(userId, provider, status) {
  const cleanProvider = assertValidProvider(provider);
  const db = getDb();
  const now = new Date().toISOString();
  await db.query(
    `UPDATE provider_keys
     SET status = $1, updated_at = $2
     WHERE user_id = $3 AND provider = $4`,
    [status, now, userId, cleanProvider],
  );
}

module.exports = {
  SUPPORTED_PROVIDERS,
  assertValidProvider,
  probeProviderKey,
  listUserKeys,
  saveUserKey,
  testUserKey,
  deleteUserKey,
  getDecryptedKeyForUser,
  markKeyStatus,
};
