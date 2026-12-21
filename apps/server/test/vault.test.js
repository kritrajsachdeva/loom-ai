import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import crypto from "crypto";
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from "jose";

const require = createRequire(import.meta.url);

function randomKeyB64(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64");
}

describe("Key vault crypto, rotation, redaction, and /api/me/keys isolation", () => {
  let server;
  let baseUrl;
  let privateKey;
  let localJwks;
  let originalFetch;
  const projectId = "loom-test-vault";
  const keyV1 = randomKeyB64(32);
  const keyV2 = randomKeyB64(32);

  async function mintToken(sub = "user-alice") {
    return new SignJWT({
      email: `${sub}@example.com`,
      email_verified: true,
      name: sub,
    })
      .setProtectedHeader({ alg: "RS256", kid: "vault-test-key" })
      .setSubject(sub)
      .setAudience(projectId)
      .setIssuer(`https://securetoken.google.com/${projectId}`)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(privateKey);
  }

  beforeEach(async () => {
    originalFetch = globalThis.fetch;
    process.env.NODE_ENV = "test";
    process.env.GROQ_API_KEY = "g-dev-key";
    process.env.OPENROUTER_API_KEY = "o-dev-key";
    process.env.FIREBASE_PROJECT_ID = projectId;
    process.env.KEYS_MASTER_SECRET = keyV1;
    process.env.KEYS_MASTER_SECRET_VERSION = "1";
    process.env.KEYS_MASTER_SECRETS = "";

    const { validateEnv } = require("../src/config/env");
    validateEnv({ force: true });

    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const publicJwk = await exportJWK(pair.publicKey);
    publicJwk.kid = "vault-test-key";
    publicJwk.alg = "RS256";
    publicJwk.use = "sig";
    localJwks = createLocalJWKSet({ keys: [publicJwk] });

    const {
      verifyFirebaseIdToken,
      setTokenVerifier,
    } = require("../src/middleware/auth");
    setTokenVerifier((token) =>
      verifyFirebaseIdToken(token, { projectId, jwks: localJwks }),
    );

    const { createApp } = require("../src/app");
    const app = createApp({ dbPath: ":memory:" });
    await app.ready;
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    const { setTokenVerifier } = require("../src/middleware/auth");
    setTokenVerifier(null);
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
    const { closeDb } = require("../src/db/db");
    await closeDb();
  });

  it("encrypts with AES-256-GCM + AAD, rejects tampering/wrong AAD, and supports key_version rotation", () => {
    const {
      buildKeyRing,
      encryptSecret,
      decryptSecret,
    } = require("../src/utils/crypto");

    const ringV1 = buildKeyRing({
      KEYS_MASTER_SECRET: keyV1,
      KEYS_MASTER_SECRET_VERSION: "1",
      KEYS_MASTER_SECRETS: "",
    });

    const plaintext = "gsk_live_test_secret_value_123456";
    const encA = encryptSecret({
      plaintext,
      userId: "user-alice",
      provider: "groq",
      keyRing: ringV1,
    });
    const encB = encryptSecret({
      plaintext,
      userId: "user-alice",
      provider: "groq",
      keyRing: ringV1,
    });

    expect(encA.iv).not.toBe(encB.iv); // fresh random 12-byte IV
    expect(Buffer.from(encA.iv, "base64").length).toBe(12);
    expect(encA.ciphertext).not.toContain(plaintext);

    // Round-trip
    expect(
      decryptSecret({
        ...encA,
        userId: "user-alice",
        provider: "groq",
        keyRing: ringV1,
      }),
    ).toBe(plaintext);

    // Wrong AAD (another user or another provider) must fail
    expect(() =>
      decryptSecret({
        ...encA,
        userId: "user-bob",
        provider: "groq",
        keyRing: ringV1,
      }),
    ).toThrow();
    expect(() =>
      decryptSecret({
        ...encA,
        userId: "user-alice",
        provider: "gemini",
        keyRing: ringV1,
      }),
    ).toThrow();

    // Tampered ciphertext must fail
    const ctBuf = Buffer.from(encA.ciphertext, "base64");
    ctBuf[0] ^= 0xff;
    expect(() =>
      decryptSecret({
        ...encA,
        ciphertext: ctBuf.toString("base64"),
        userId: "user-alice",
        provider: "groq",
        keyRing: ringV1,
      }),
    ).toThrow();

    // Key rotation: bump current version to 2 while retaining version 1
    const ringV2 = buildKeyRing({
      KEYS_MASTER_SECRET: keyV2,
      KEYS_MASTER_SECRET_VERSION: "2",
      KEYS_MASTER_SECRETS: JSON.stringify({ 1: keyV1 }),
    });

    // Old v1 ciphertext still decrypts under rotated keyring
    expect(
      decryptSecret({
        ...encA,
        userId: "user-alice",
        provider: "groq",
        keyRing: ringV2,
      }),
    ).toBe(plaintext);

    // New secret encrypts with key_version 2
    const encV2 = encryptSecret({
      plaintext: "gsk_rotated_secret_654321",
      userId: "user-alice",
      provider: "groq",
      keyRing: ringV2,
    });
    expect(encV2.keyVersion).toBe(2);
    expect(
      decryptSecret({
        ...encV2,
        userId: "user-alice",
        provider: "groq",
        keyRing: ringV2,
      }),
    ).toBe("gsk_rotated_secret_654321");
  });

  it("enforces production KEYS_MASTER_SECRET length and ignores env provider keys in production", () => {
    const {
      validateProductionSecurity,
      getActiveProviders,
    } = require("../src/config/env");

    expect(() =>
      validateProductionSecurity(
        {
          DATABASE_URL: "postgres://user:pass@localhost/db",
          FIREBASE_PROJECT_ID: "proj",
          KEYS_MASTER_SECRET: "",
          KEYS_MASTER_SECRET_VERSION: 1,
          KEYS_MASTER_SECRETS: "",
        },
        { isProd: true },
      ),
    ).toThrow(/KEYS_MASTER_SECRET is required/);

    expect(() =>
      validateProductionSecurity(
        {
          DATABASE_URL: "postgres://user:pass@localhost/db",
          FIREBASE_PROJECT_ID: "proj",
          KEYS_MASTER_SECRET: randomKeyB64(16),
          KEYS_MASTER_SECRET_VERSION: 1,
          KEYS_MASTER_SECRETS: "",
        },
        { isProd: true },
      ),
    ).toThrow(/32 bytes/);

    expect(() =>
      validateProductionSecurity(
        {
          DATABASE_URL: "postgres://user:pass@localhost/db",
          FIREBASE_PROJECT_ID: "proj",
          KEYS_MASTER_SECRET: keyV1,
          KEYS_MASTER_SECRET_VERSION: 1,
          KEYS_MASTER_SECRETS: "",
        },
        { isProd: true },
      ),
    ).not.toThrow();

    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      expect(
        getActiveProviders({
          GROQ_API_KEY: "gsk_should_be_ignored",
          OPENROUTER_API_KEY: "sk-or-v1-should_be_ignored",
        }),
      ).toEqual([]);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("validates keys on save/test, exposes only metadata in /api/me, and isolates keys between users", async () => {
    const aliceToken = await mintToken("user-alice");
    const bobToken = await mintToken("user-bob");

    let groqUpstreamStatus = 200;
    globalThis.fetch = vi.fn(async (url, init) => {
      if (String(url).startsWith(baseUrl)) {
        return originalFetch(url, init);
      }
      if (String(url).includes("api.groq.com")) {
        return new Response(
          JSON.stringify(
            groqUpstreamStatus === 200
              ? { data: [{ id: "llama-3.1-8b-instant" }] }
              : { error: { message: "bad key" } },
          ),
          { status: groqUpstreamStatus },
        );
      }
      if (String(url).includes("api.cloudflare.com")) {
        return new Response(
          JSON.stringify({ success: true, result: [{ name: "@cf/meta/llama" }] }),
          { status: 200 },
        );
      }
      throw new Error("Network ECONNREFUSED");
    });

    // Invalid key must fail and NOT be stored
    groqUpstreamStatus = 401;
    const badRes = await fetch(`${baseUrl}/api/me/keys/groq`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ apiKey: "gsk_bad_secret_00001" }),
    });
    expect(badRes.status).toBe(400);
    const badJson = await badRes.json();
    expect(badJson.error).toMatch(/Invalid API key/i);
    expect(badJson.error).not.toContain("gsk_bad_secret_00001");

    // Quota exhaustion & network errors return clean messages without saving
    groqUpstreamStatus = 429;
    const quotaRes = await fetch(`${baseUrl}/api/me/keys/groq`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ apiKey: "gsk_quota_secret_0002" }),
    });
    expect(quotaRes.status).toBe(429);

    // Cloudflare requires accountId
    const cfMissingRes = await fetch(`${baseUrl}/api/me/keys/cloudflare`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ apiKey: "cf_valid_token_9988" }),
    });
    expect(cfMissingRes.status).toBe(400);

    // Valid Groq + Cloudflare save succeeds and never returns plaintext
    groqUpstreamStatus = 200;
    const saveGroq = await fetch(`${baseUrl}/api/me/keys/groq`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ apiKey: "gsk_alice_secret_7788" }),
    });
    expect(saveGroq.status).toBe(200);
    const saveGroqJson = await saveGroq.json();
    expect(saveGroqJson.data.key).toMatchObject({
      provider: "groq",
      last4: "7788",
      status: "ok",
    });
    expect(JSON.stringify(saveGroqJson)).not.toContain("gsk_alice_secret_7788");

    const saveCf = await fetch(`${baseUrl}/api/me/keys/cloudflare`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        apiKey: "cf_alice_token_4455",
        accountId: "cf-acct-123",
      }),
    });
    expect(saveCf.status).toBe(200);

    // GET /api/me shows metadata summaries only
    const meAlice = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    const meAliceJson = await meAlice.json();
    expect(meAliceJson.data.providers.groq.last4).toBe("7788");
    expect(meAliceJson.data.providers.cloudflare.hasAccountId).toBe(true);
    expect(JSON.stringify(meAliceJson)).not.toContain("gsk_alice_secret_7788");
    expect(JSON.stringify(meAliceJson)).not.toContain("cf_alice_token_4455");

    // Re-test updates status to invalid if key gets revoked upstream
    groqUpstreamStatus = 401;
    const retestRes = await fetch(`${baseUrl}/api/me/keys/groq/test`, {
      method: "POST",
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(retestRes.status).toBe(200);
    const retestJson = await retestRes.json();
    expect(retestJson.data.key.ok).toBe(false);
    expect(retestJson.data.key.status).toBe("invalid");

    // Isolation: User B sees empty providers and gets 404 testing/deleting User A's keys
    const meBob = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    expect((await meBob.json()).data.providers).toEqual({});

    const bobTestAlice = await fetch(`${baseUrl}/api/me/keys/groq/test`, {
      method: "POST",
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    expect(bobTestAlice.status).toBe(404);

    const bobDeleteAlice = await fetch(`${baseUrl}/api/me/keys/groq`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    expect(bobDeleteAlice.status).toBe(404);

    // Alice deletes her own key
    const aliceDelete = await fetch(`${baseUrl}/api/me/keys/groq`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    expect(aliceDelete.status).toBe(200);
  });

  it("never leaks seeded fake secrets in logs, error responses, SSE events, or DB trace rows", async () => {
    const fakeCustomSecret = "custom_vault_secret_xyz_987654321";
    const fakePrefixSecret = "gsk_seeded_secret_token_alpha_4321";

    const logLines = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((...args) => {
      logLines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation((...args) => {
      logLines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });

    const { logger } = require("../src/utils/logger");
    const { withRedactedSecrets, redact } = require("../src/utils/redact");
    const { saveRun, getRunTrace } = require("../src/services/runs.service");
    const { createConversation } = require("../src/services/conversations.service");
    const { runPipeline } = require("../src/orchestrator/run-pipeline");
    const { getDb } = require("../src/db/db");

    const aliceToken = await mintToken("user-alice");

    // Probe error containing Authorization header + secret fragment must never appear in HTTP error or logs
    globalThis.fetch = vi.fn(async (url, init) => {
      if (String(url).startsWith(baseUrl)) {
        return originalFetch(url, init);
      }
      // Upstream fails during streaming / completion while echoing key in body
      return new Response(
        JSON.stringify({
          error: {
            message: `Unauthorized Authorization: Bearer ${fakeCustomSecret} key=${fakePrefixSecret}`,
          },
        }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    });

    // Save a valid encrypted secret row for comparison
    const { encryptSecret } = require("../src/utils/crypto");
    const { buildKeyRing } = require("../src/utils/crypto");
    const enc = encryptSecret({
      plaintext: fakeCustomSecret,
      userId: "user-alice",
      provider: "groq",
      keyRing: buildKeyRing(),
    });
    const db = getDb();
    const now = new Date().toISOString();
    await db.query(
      `INSERT INTO provider_keys (
        user_id, provider, ciphertext, iv, auth_tag, key_version,
        account_id, last4, status, last_checked_at, created_at, updated_at
      ) VALUES ($1, 'groq', $2, $3, $4, $5, NULL, '4321', 'ok', $6, $6, $6)`,
      ["user-alice", enc.ciphertext, enc.iv, enc.authTag, enc.keyVersion, now],
    );

    const sseEvents = [];
    const conv = await createConversation({ userId: "user-alice", title: "Redaction check" });

    let runResult;
    await withRedactedSecrets([fakeCustomSecret, fakePrefixSecret], async () => {
      logger.error(
        `Upstream header Authorization: Bearer ${fakeCustomSecret} failed with ${fakePrefixSecret}`,
        { headers: { "x-goog-api-key": fakeCustomSecret } },
      );

      runResult = await runPipeline({
        message: "Say hi",
        conversationId: conv.id,
        userId: "user-alice",
        emit: (event, data) => sseEvents.push({ event, data: redact(data) }),
      });

      await saveRun(runResult);
    });

    // Also test POST /api/chat route SSE output with echoed upstream secret
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message: "hi", conversationId: conv.id }),
    });
    const sseBody = await chatRes.text();

    logSpy.mockRestore();
    errSpy.mockRestore();

    const combinedLogs = logLines.join("\n");
    const combinedSse = JSON.stringify(sseEvents) + "\n" + sseBody;
    const trace = await getRunTrace(runResult.runId, "user-alice");

    // Check every non-vault DB table for any occurrence of either secret
    const runsRows = (await db.query("SELECT * FROM runs")).rows;
    const subtasksRows = (await db.query("SELECT * FROM subtasks")).rows;
    const msgRows = (await db.query("SELECT * FROM messages")).rows;
    const combinedDb = JSON.stringify({ runsRows, subtasksRows, msgRows });

    for (const secret of [fakeCustomSecret, fakePrefixSecret]) {
      expect(combinedLogs).not.toContain(secret);
      expect(combinedSse).not.toContain(secret);
      expect(JSON.stringify(trace)).not.toContain(secret);
      expect(combinedDb).not.toContain(secret);
    }

    // Encrypted column stores ciphertext (still not plaintext)
    const keyRows = (await db.query("SELECT ciphertext FROM provider_keys")).rows;
    expect(keyRows).toHaveLength(1);
    expect(keyRows[0].ciphertext).not.toContain(fakeCustomSecret);
  });
});
