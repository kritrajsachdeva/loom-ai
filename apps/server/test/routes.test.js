import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";

const require = createRequire(import.meta.url);

async function* makeStream(chunks) {
  for (const text of chunks) {
    yield { text, usage: { tokensIn: 4, tokensOut: 4, totalTokens: 8 } };
  }
}

function parseSseText(raw) {
  const events = [];
  for (const block of raw.split("\n\n")) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let event = "message";
    let data = "";
    for (const line of trimmed.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data = line.slice(5).trim();
    }
    events.push({ event, data: data ? JSON.parse(data) : null });
  }
  return events;
}

describe("API routes, SQLite persistence, feedback, and log export", () => {
  let server;
  let baseUrl;
  let tmpDir;
  let mockCallModelImpl;

  beforeEach(async () => {
    process.env.NODE_ENV = "test";
    process.env.GROQ_API_KEY = "g-key";
    process.env.OPENROUTER_API_KEY = "o-key";
    const { validateEnv } = require("../src/config/env");
    validateEnv({ force: true });

    mockCallModelImpl = async ({ role }) => {
      if (role === "planner") {
        return {
          text: JSON.stringify({
            mode: "single",
            subtasks: [
              {
                id: "t1",
                title: "Say hello",
                task_type: "general",
                prompt: "Say hello",
                depends_on: [],
              },
            ],
          }),
          provider: "groq",
          model: "p-1",
        };
      }
      return {
        stream: makeStream(["Hello ", "from Loom!"]),
        provider: "openrouter",
        model: "s-1",
      };
    };

    const callModelMod = require("../src/providers/call-model");
    vi.spyOn(callModelMod, "callModel").mockImplementation((...args) =>
      mockCallModelImpl(...args),
    );

    for (const mod of [
      "../src/orchestrator/specialist",
      "../src/orchestrator/planner",
      "../src/orchestrator/dispatcher",
      "../src/orchestrator/merger",
      "../src/orchestrator/run-pipeline",
      "../src/routes/chat.routes",
      "../src/app",
    ]) {
      delete require.cache[require.resolve(mod)];
    }

    const { setTokenVerifier } = require("../src/middleware/auth");
    setTokenVerifier(async (token) => ({
      userId: token,
      email: `${token}@example.com`,
      name: token,
    }));

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-test-"));
    const { createApp } = require("../src/app");
    const app = createApp({ dbPath: ":memory:" });
    await app.ready;
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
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
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  it("serves health, streams /api/chat SSE, persists trace, saves feedback, and exports JSONL", async () => {
    const headers = {
      "Content-Type": "application/json",
      Authorization: "Bearer user-test-1234",
    };

    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthJson = await healthRes.json();
    expect(healthRes.status).toBe(200);
    expect(healthJson.success).toBe(true);
    expect(healthJson.data.providers.groq.configured).toBe(true);

    // Chat SSE
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message: "Say hello" }),
    });
    expect(chatRes.status).toBe(200);
    const sseRaw = await chatRes.text();
    const sseEvents = parseSseText(sseRaw);
    expect(sseEvents.map((e) => e.event)).toEqual([
      "run_started",
      "plan",
      "subtask_started",
      "token",
      "token",
      "subtask_done",
      "done",
    ]);

    const { runId, conversationId } = sseEvents[0].data;

    // Conversations list & detail
    const listRes = await fetch(`${baseUrl}/api/conversations`, { headers });
    const listJson = await listRes.json();
    expect(listJson.data.conversations).toHaveLength(1);
    expect(listJson.data.conversations[0].id).toBe(conversationId);

    const convRes = await fetch(
      `${baseUrl}/api/conversations/${conversationId}`,
      { headers },
    );
    const convJson = await convRes.json();
    expect(convJson.data.messages).toHaveLength(2);
    expect(convJson.data.messages[1].content).toBe("Hello from Loom!");

    // Run trace
    const runRes = await fetch(`${baseUrl}/api/runs/${runId}`, { headers });
    const runJson = await runRes.json();
    expect(runJson.data.run.subtasks).toHaveLength(1);
    expect(runJson.data.run.subtasks[0].provider).toBe("openrouter");

    // Feedback
    const fbRes = await fetch(`${baseUrl}/api/feedback`, {
      method: "POST",
      headers,
      body: JSON.stringify({ runId, rating: -1, comment: "Too short" }),
    });
    expect(fbRes.status).toBe(201);

    // Regenerate replaces assistant response without duplicating the user message
    const regenRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        conversationId,
        message: "Say hello",
        regenerate: true,
      }),
    });
    expect(regenRes.status).toBe(200);
    await regenRes.text();

    const afterRegenRes = await fetch(
      `${baseUrl}/api/conversations/${conversationId}`,
      { headers },
    );
    const afterRegenJson = await afterRegenRes.json();
    expect(afterRegenJson.data.messages).toHaveLength(2);
    expect(
      afterRegenJson.data.messages.filter((m) => m.role === "user"),
    ).toHaveLength(1);

    // Earlier conversation attachment helper works across follow-up turns
    const {
      addMessage,
      getLatestConversationAttachments,
    } = require("../src/services/conversations.service");
    await addMessage({
      conversationId,
      role: "user",
      content: "analyze pdf",
      attachments: [
        {
          id: "a1",
          name: "doc.pdf",
          kind: "pdf",
          size: 120,
          textContent: "Java basics",
        },
      ],
    });
    const carried = await getLatestConversationAttachments(conversationId);
    expect(carried).toHaveLength(1);
    expect(carried[0].name).toBe("doc.pdf");

    // Export logs
    const {
      exportLogsToJsonl,
    } = require("../src/services/export-logs.service");
    const exported = await exportLogsToJsonl(tmpDir);
    expect(exported.count).toBe(2);
    const lines = fs.readFileSync(exported.outPath, "utf8").trim().split("\n");
    const record = JSON.parse(lines[0]);
    expect(record.run.id).toBe(runId);
    expect(record.feedback).toHaveLength(1);
    expect(record.feedback[0].rating).toBe(-1);
  });

  it("persists partial streamed response when client disconnects mid-stream", async () => {
    mockCallModelImpl = async ({ role, signal }) => {
      if (role === "planner") {
        return {
          text: JSON.stringify({
            mode: "single",
            subtasks: [
              {
                id: "t1",
                title: "Slow stream",
                task_type: "general",
                prompt: "stream",
                depends_on: [],
              },
            ],
          }),
          provider: "groq",
          model: "p-1",
        };
      }
      return {
        stream: (async function* () {
          yield { text: "Partial answer ", usage: null };
          await new Promise((_, reject) => {
            const t = setTimeout(() => reject(new Error("timeout")), 5000);
            signal?.addEventListener("abort", () => {
              clearTimeout(t);
              reject(signal.reason || new Error("Aborted"));
            });
          });
        })(),
        provider: "groq",
        model: "s-1",
      };
    };

    const headers = {
      "Content-Type": "application/json",
      Authorization: "Bearer user-stop-test-1234",
    };

    const ac = new AbortController();
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message: "stop me halfway" }),
      signal: ac.signal,
    });

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let conversationId = null;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const txt = decoder.decode(value);
        const m = txt.match(/"conversationId":"([^"]+)"/);
        if (m) conversationId = m[1];
        if (txt.includes("Partial answer")) {
          ac.abort();
          break;
        }
      }
    } catch {
      // Expected AbortError when aborting reader
    }
    await reader.cancel().catch(() => {});
    await new Promise((r) => setTimeout(r, 80));

    expect(conversationId).toBeTruthy();
    const convRes = await fetch(
      `${baseUrl}/api/conversations/${conversationId}`,
      { headers },
    );
    const convJson = await convRes.json();
    const assistantMsg = convJson.data.messages.find(
      (m) => m.role === "assistant",
    );
    expect(assistantMsg).toBeTruthy();
    expect(assistantMsg.content).toContain("Partial answer");
  });

  it("pins conversations via PATCH /api/conversations/:id and sorts pinned chats first", async () => {
    const {
      createConversation,
    } = require("../src/services/conversations.service");
    const userId = "user-pin-test-12345";
    const olderConv = await createConversation(userId, "Older Pinned");
    await new Promise((r) => setTimeout(r, 15));
    const newerConv = await createConversation(userId, "Newer Regular");

    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${userId}`,
    };

    const patchRes = await fetch(
      `${baseUrl}/api/conversations/${olderConv.id}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({ pinned: true }),
      },
    );
    expect(patchRes.status).toBe(200);
    const patchJson = await patchRes.json();
    expect(patchJson.data.conversation.pinned).toBe(1);

    const listRes = await fetch(`${baseUrl}/api/conversations`, { headers });
    const listJson = await listRes.json();
    expect(listJson.data.conversations.map((c) => c.id)).toEqual([
      olderConv.id,
      newerConv.id,
    ]);
  });

  it("handles create-pdf requests without code generation and emits a downloadable PDF artifact", async () => {
    const observed = [];
    mockCallModelImpl = async ({ taskType }) => {
      observed.push(taskType);
      return {
        stream: (async function* () {
          yield {
            text: "# One Page Summary\n\n- Point A\n- Point B",
            usage: null,
          };
        })(),
        provider: "groq",
        model: "s-1",
      };
    };

    const headers = {
      "Content-Type": "application/json",
      Authorization: "Bearer user-pdf-artifact-123",
    };
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        message: "create a pdf of one page of this summary",
      }),
    });

    const bodyText = await res.text();
    expect(res.status).toBe(200);
    expect(observed[0]).not.toBe("code");
    expect(bodyText).toContain("event: artifact");
    expect(bodyText).toContain("one-page-summary.pdf");
    expect(bodyText).toContain('"pageCount":1');
    expect(bodyText).toContain("data:application/pdf;base64,");
  });

  it("paginates conversations via ?limit= and ?offset= with total and hasMore metadata", async () => {
    const {
      createConversation,
    } = require("../src/services/conversations.service");
    const userId = "user-paging-test-123";
    await createConversation(userId, "Chat 1");
    await createConversation(userId, "Chat 2");
    await createConversation(userId, "Chat 3");

    const headers = { Authorization: `Bearer ${userId}` };
    const page1Res = await fetch(
      `${baseUrl}/api/conversations?limit=2&offset=0`,
      { headers },
    );
    const page1 = await page1Res.json();
    expect(page1Res.status).toBe(200);
    expect(page1.data.conversations).toHaveLength(2);
    expect(page1.data.total).toBe(3);
    expect(page1.data.hasMore).toBe(true);

    const page2Res = await fetch(
      `${baseUrl}/api/conversations?limit=2&offset=2`,
      { headers },
    );
    const page2 = await page2Res.json();
    expect(page2.data.conversations).toHaveLength(1);
    expect(page2.data.total).toBe(3);
    expect(page2.data.hasMore).toBe(false);
  });

  it("derives chat titles from attached file names or first meaningful request instead of generic filler", async () => {
    const {
      makeTitleFromMessage,
      createConversation,
      addMessage,
      getConversation,
    } = require("../src/services/conversations.service");

    expect(
      makeTitleFromMessage(
        "Please analyze the attached file(s): Java_Viva_Notes.pdf",
        [{ name: "Java_Viva_Notes.pdf" }],
      ),
    ).toBe("Java_Viva_Notes.pdf");

    expect(
      makeTitleFromMessage("summarize this pdf", [
        { name: "Q4_Financials.pdf" },
      ]),
    ).toBe("Q4_Financials.pdf");

    const sessionId = "session-title-test-123";
    const conv = await createConversation(sessionId);
    await addMessage({ conversationId: conv.id, role: "user", content: "hi" });
    expect((await getConversation(conv.id, sessionId)).conversation.title).toBe(
      "New Chat",
    );

    await addMessage({
      conversationId: conv.id,
      role: "user",
      content: "please explain how SQLite WAL mode works",
    });
    expect((await getConversation(conv.id, sessionId)).conversation.title).toBe(
      "Explain how SQLite WAL mode works",
    );
  });
});
