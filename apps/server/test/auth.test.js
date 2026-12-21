import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "module";
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from "jose";

const require = createRequire(import.meta.url);

describe("Firebase JWKS auth middleware, /api/me, and per-user isolation", () => {
  let server;
  let baseUrl;
  let privateKey;
  let localJwks;
  const projectId = "loom-test-firebase";

  async function mintToken({
    sub = "user-alice",
    email = "alice@example.com",
    emailVerified = true,
    aud = projectId,
    iss = `https://securetoken.google.com/${projectId}`,
    expiresIn = "10m",
  } = {}) {
    return new SignJWT({
      email,
      email_verified: emailVerified,
      name: sub,
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
      .setSubject(sub)
      .setAudience(aud)
      .setIssuer(iss)
      .setIssuedAt()
      .setExpirationTime(expiresIn)
      .sign(privateKey);
  }

  beforeEach(async () => {
    process.env.NODE_ENV = "test";
    process.env.GROQ_API_KEY = "g-key";
    process.env.OPENROUTER_API_KEY = "o-key";
    process.env.FIREBASE_PROJECT_ID = projectId;
    const { validateEnv } = require("../src/config/env");
    validateEnv({ force: true });

    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const publicJwk = await exportJWK(pair.publicKey);
    publicJwk.kid = "test-key-1";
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
    const { setTokenVerifier } = require("../src/middleware/auth");
    setTokenVerifier(null);
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
    const { closeDb } = require("../src/db/db");
    await closeDb();
  });

  it("rejects missing, invalid, wrong-audience, and unverified tokens while leaving /api/health open", async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);

    // Missing auth fails even if legacy X-Session-Id is sent
    const noAuth = await fetch(`${baseUrl}/api/conversations`, {
      headers: { "X-Session-Id": "session-legacy-123" },
    });
    expect(noAuth.status).toBe(401);

    // Bad signature / gibberish token
    const badSig = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: "Bearer not.a.jwt" },
    });
    expect(badSig.status).toBe(401);

    // Wrong audience
    const wrongAudToken = await mintToken({ aud: "other-project" });
    const wrongAud = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${wrongAudToken}` },
    });
    expect(wrongAud.status).toBe(401);

    // Unverified email
    const unverifiedToken = await mintToken({ emailVerified: false });
    const unverified = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${unverifiedToken}` },
    });
    expect(unverified.status).toBe(403);
  });

  it("provisions and updates /api/me profile from verified JWT sub only", async () => {
    const aliceToken = await mintToken({ sub: "user-alice" });
    const res1 = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    const j1 = await res1.json();
    expect(res1.status).toBe(200);
    expect(j1.data.profile.userId).toBe("user-alice");
    expect(j1.data.profile.excludeTrainingProviders).toBe(false);
    expect(j1.data.profile.allowTrainingExport).toBe(false);

    const res2 = await fetch(`${baseUrl}/api/me`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        displayName: "Alice Dev",
        excludeTrainingProviders: true,
        allowTrainingExport: true,
        onboardingDone: true,
      }),
    });
    const j2 = await res2.json();
    expect(res2.status).toBe(200);
    expect(j2.data.profile.displayName).toBe("Alice Dev");
    expect(j2.data.profile.excludeTrainingProviders).toBe(true);
    expect(j2.data.profile.allowTrainingExport).toBe(true);
    expect(j2.data.profile.onboardingDone).toBe(true);
  });

  it("strictly isolates conversations, runs, and feedback between User A and User B", async () => {
    const aliceToken = await mintToken({ sub: "user-alice" });
    const bobToken = await mintToken({ sub: "user-bob", email: "bob@example.com" });

    // Alice creates a conversation and saves a run directly for isolation testing
    const createRes = await fetch(`${baseUrl}/api/conversations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ title: "Alice Secret Chat" }),
    });
    expect(createRes.status).toBe(201);
    const convId = (await createRes.json()).data.conversation.id;

    const { saveRun } = require("../src/services/runs.service");
    const runId = "run-alice-1";
    await saveRun({
      runId,
      conversationId: convId,
      userMessage: "Alice question",
      mode: "single",
      plan: { mode: "single", subtasks: [] },
      finalAnswer: "Alice answer",
      subtasks: [],
    });

    // Bob sees empty conversation list
    const bobList = await fetch(`${baseUrl}/api/conversations`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    expect((await bobList.json()).data.conversations).toEqual([]);

    // Bob gets 404 on Alice's conversation GET, PATCH, DELETE, /api/chat, /api/runs/:id, and /api/feedback
    const bobGet = await fetch(`${baseUrl}/api/conversations/${convId}`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    expect(bobGet.status).toBe(404);

    const bobPatch = await fetch(`${baseUrl}/api/conversations/${convId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bobToken}`,
      },
      body: JSON.stringify({ title: "Hacked" }),
    });
    expect(bobPatch.status).toBe(404);

    const bobDelete = await fetch(`${baseUrl}/api/conversations/${convId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    expect(bobDelete.status).toBe(404);

    const bobChat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bobToken}`,
      },
      body: JSON.stringify({ conversationId: convId, message: "Hi Alice" }),
    });
    expect(bobChat.status).toBe(404);

    const bobRun = await fetch(`${baseUrl}/api/runs/${runId}`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    });
    expect(bobRun.status).toBe(404);

    const bobFb = await fetch(`${baseUrl}/api/feedback`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bobToken}`,
      },
      body: JSON.stringify({ runId, rating: 1 }),
    });
    expect(bobFb.status).toBe(404);
  });
});
