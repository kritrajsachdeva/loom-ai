const crypto = require("crypto");

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

const DEV_FALLBACK_KEY = crypto.scryptSync(
  "loom-ai-dev-only-master-key",
  "loom-ai-dev-salt",
  KEY_BYTES,
);

function decodeMasterKey(rawValue, label = "KEYS_MASTER_SECRET") {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) {
    throw new Error(`${label} is missing.`);
  }
  const buf = Buffer.from(trimmed, "base64");
  if (buf.length !== KEY_BYTES) {
    throw new Error(
      `${label} must decode to exactly ${KEY_BYTES} bytes (got ${buf.length}).`,
    );
  }
  return buf;
}

function parseAdditionalSecrets(raw) {
  const map = new Map();
  const text = String(raw || "").trim();
  if (!text) return map;

  if (text.startsWith("{")) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw new Error(`Invalid JSON in KEYS_MASTER_SECRETS: ${err.message}`);
    }
    for (const [verStr, b64] of Object.entries(parsed || {})) {
      const ver = Number.parseInt(verStr, 10);
      if (!Number.isInteger(ver) || ver < 1) {
        throw new Error(`Invalid key version in KEYS_MASTER_SECRETS: ${verStr}`);
      }
      map.set(ver, decodeMasterKey(b64, `KEYS_MASTER_SECRETS[${ver}]`));
    }
    return map;
  }

  for (const entry of text.split(",")) {
    const clean = entry.trim();
    if (!clean) continue;
    const idx = clean.indexOf(":");
    if (idx <= 0) {
      throw new Error(
        `Invalid KEYS_MASTER_SECRETS entry (expected "version:base64").`,
      );
    }
    const ver = Number.parseInt(clean.slice(0, idx).trim(), 10);
    const b64 = clean.slice(idx + 1).trim();
    if (!Number.isInteger(ver) || ver < 1) {
      throw new Error(`Invalid key version in KEYS_MASTER_SECRETS: ${ver}`);
    }
    map.set(ver, decodeMasterKey(b64, `KEYS_MASTER_SECRETS[${ver}]`));
  }
  return map;
}

/**
 * Builds the in-memory encryption keyring from environment configuration.
 * Enforces a 32-byte KEYS_MASTER_SECRET in production.
 */
function buildKeyRing(envObj = process.env, { isProd } = {}) {
  const prod =
    typeof isProd === "boolean"
      ? isProd
      : (envObj.NODE_ENV || process.env.NODE_ENV) === "production";

  const keysByVersion = parseAdditionalSecrets(envObj.KEYS_MASTER_SECRETS);
  const rawVersion = envObj.KEYS_MASTER_SECRET_VERSION ?? "1";
  const currentVersion = Number.parseInt(String(rawVersion), 10);
  if (!Number.isInteger(currentVersion) || currentVersion < 1) {
    throw new Error("KEYS_MASTER_SECRET_VERSION must be a positive integer.");
  }

  const rawPrimary = String(envObj.KEYS_MASTER_SECRET || "").trim();
  if (rawPrimary) {
    keysByVersion.set(
      currentVersion,
      decodeMasterKey(rawPrimary, "KEYS_MASTER_SECRET"),
    );
  } else if (prod) {
    throw new Error(
      "KEYS_MASTER_SECRET is required in production (32 random bytes, base64).",
    );
  } else if (!keysByVersion.has(currentVersion)) {
    keysByVersion.set(currentVersion, DEV_FALLBACK_KEY);
  }

  return { currentVersion, keysByVersion };
}

function buildAad(userId, provider) {
  if (!userId || !provider) {
    throw new Error("userId and provider are required for AAD binding.");
  }
  return Buffer.from(`${userId}:${provider}`, "utf8");
}

function encryptSecret({ plaintext, userId, provider, keyRing }) {
  if (typeof plaintext !== "string" || !plaintext) {
    throw new Error("Plaintext secret must be a non-empty string.");
  }
  const ring = keyRing || buildKeyRing();
  const keyVersion = ring.currentVersion;
  const masterKey = ring.keysByVersion.get(keyVersion);
  if (!masterKey || masterKey.length !== KEY_BYTES) {
    throw new Error(`No 32-byte master key loaded for version ${keyVersion}.`);
  }

  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, masterKey, iv);
  cipher.setAAD(buildAad(userId, provider));

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion,
  };
}

function decryptSecret({
  ciphertext,
  iv,
  authTag,
  keyVersion,
  userId,
  provider,
  keyRing,
}) {
  const ring = keyRing || buildKeyRing();
  const ver = Number(keyVersion);
  const masterKey = ring.keysByVersion.get(ver);
  if (!masterKey || masterKey.length !== KEY_BYTES) {
    throw new Error(`Missing master key for key_version ${ver}.`);
  }

  const ivBuf = Buffer.from(String(iv || ""), "base64");
  const tagBuf = Buffer.from(String(authTag || ""), "base64");
  const ctBuf = Buffer.from(String(ciphertext || ""), "base64");

  if (ivBuf.length !== IV_BYTES || tagBuf.length !== TAG_BYTES) {
    throw new Error("Invalid encrypted secret envelope.");
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, masterKey, ivBuf);
  decipher.setAAD(buildAad(userId, provider));
  decipher.setAuthTag(tagBuf);

  const decrypted = Buffer.concat([decipher.update(ctBuf), decipher.final()]);
  return decrypted.toString("utf8");
}

module.exports = {
  KEY_BYTES,
  decodeMasterKey,
  buildKeyRing,
  encryptSecret,
  decryptSecret,
};
