import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);

describe("callModel provider fallback and limiter", () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.GROQ_API_KEY = "test-groq-key";
    process.env.OPENROUTER_API_KEY = "test-or-key";
    process.env.GEMINI_API_KEY = "";
    process.env.NVIDIA_API_KEY = "";
    process.env.CLOUDFLARE_API_TOKEN = "";
    process.env.CLOUDFLARE_ACCOUNT_ID = "";
    process.env.EXCLUDE_TRAINING_PROVIDERS = "false";

    const { validateEnv } = require("../src/config/env");
    validateEnv({ force: true });

    const { limiter } = require("../src/providers/limiter");
    limiter.resetAll();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("falls through to next provider on 429 and skips cooling-down provider afterwards", async () => {
    const { callModel } = require("../src/providers/call-model");
    const { limiter } = require("../src/providers/limiter");

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers({ "retry-after": "10" }),
        text: async () =>
          JSON.stringify({ error: { message: "Rate limited" } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: '{"mode":"single"}' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
      });
    global.fetch = fetchMock;

    const result = await callModel({
      role: "planner",
      messages: [{ role: "user", content: "hi" }],
    });

    expect(result.provider).toBe("openrouter");
    expect(result.text).toBe('{"mode":"single"}');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(limiter.canUse("groq").ok).toBe(false);
    expect(limiter.canUse("groq").reason).toBe("cooling_down");
  });

  it("skips providers without configured API keys", async () => {
    process.env.GROQ_API_KEY = "";
    const { validateEnv } = require("../src/config/env");
    validateEnv({ force: true });

    const { callModel } = require("../src/providers/call-model");
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        choices: [{ message: { content: "from openrouter" } }],
      }),
    });
    global.fetch = fetchMock;

    const res = await callModel({
      role: "planner",
      messages: [{ role: "user", content: "hello" }],
    });

    expect(res.provider).toBe("openrouter");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("openrouter.ai");
  });

  it("skips provider with exhausted daily quota until reset time", async () => {
    const { callModel } = require("../src/providers/call-model");
    const { limiter } = require("../src/providers/limiter");

    limiter.markQuotaExhausted("groq");
    expect(limiter.canUse("groq").ok).toBe(false);
    expect(limiter.canUse("groq").reason).toBe("out_of_quota");

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        choices: [{ message: { content: "fallback ok" } }],
      }),
    });
    global.fetch = fetchMock;

    const res = await callModel({
      role: "planner",
      messages: [{ role: "user", content: "test" }],
    });

    expect(res.provider).toBe("openrouter");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Advance past nextResetAt and verify groq is usable again
    const groqState = limiter.states.get("groq");
    expect(limiter.canUse("groq", groqState.nextResetAt + 1000).ok).toBe(true);
  });

  it("throws a clear error when all providers fail", async () => {
    const { callModel } = require("../src/providers/call-model");

    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers(),
      text: async () => "Service unavailable",
    });

    await expect(
      callModel({
        role: "planner",
        messages: [{ role: "user", content: "fail" }],
      }),
    ).rejects.toThrow(/All providers failed/);
  });

  it("falls through when a streaming provider ends with zero text tokens", async () => {
    const { callModel } = require("../src/providers/call-model");
    const encoder = new TextEncoder();

    const emptySse = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n\n',
          ),
        );
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    });
    const okSse = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"Real output"}}]}\n\n',
          ),
        );
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    });

    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        body: emptySse,
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        body: okSse,
      });

    const res = await callModel({
      role: "specialist",
      taskType: "general",
      messages: [{ role: "user", content: "hi" }],
      stream: true,
    });

    expect(res.provider).toBe("openrouter");
    let text = "";
    for await (const chunk of res.stream) text += chunk.text;
    expect(text).toBe("Real output");
  });

  it("uses native Gemini streamGenerateContent SSE and throws on premature OpenAI SSE EOF", async () => {
    process.env.GEMINI_API_KEY = "gem-key";
    const { validateEnv } = require("../src/config/env");
    validateEnv({ force: true });

    const { callModel } = require("../src/providers/call-model");
    const { parseSseStream } = require("../src/providers/openai-compatible");
    const encoder = new TextEncoder();

    const geminiSse = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"Full response "}]}}]}\n\n',
          ),
        );
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"completed cleanly."}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":5,"totalTokenCount":15}}\n\n',
          ),
        );
        controller.close();
      },
    });

    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      body: geminiSse,
    });

    const res = await callModel({
      role: "specialist",
      taskType: "summarize_rewrite",
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "Summarize" },
      ],
      stream: true,
    });

    expect(res.provider).toBe("gemini");
    expect(global.fetch.mock.calls[0][0]).toContain(
      ":streamGenerateContent?alt=sse",
    );
    let out = "";
    for await (const chunk of res.stream) out += chunk.text;
    expect(out).toBe("Full response completed cleanly.");

    // Terminal SSE usage chunk (after last text chunk, before [DONE]) is captured by limiter
    const usageOnlyTailSse = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n',
          ),
        );
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n',
          ),
        );
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    });
    global.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      body: usageOnlyTailSse,
    });
    const streamRes = await callModel({
      role: "specialist",
      taskType: "general",
      messages: [{ role: "user", content: "hi" }],
      stream: true,
    });
    let txt = "";
    for await (const c of streamRes.stream) {
      if (c.text) txt += c.text;
    }
    expect(txt).toBe("Hi");
    const { limiter } = require("../src/providers/limiter");
    expect(limiter.states.get("groq").tokensToday).toBeGreaterThanOrEqual(12);

    // Premature SSE EOF without [DONE] or finish_reason throws so incomplete text is flagged
    const truncatedSse = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"choices":[{"delta":{"content":"Cut off"}}]}\n\n',
          ),
        );
        controller.close();
      },
    });
    const iter = parseSseStream(truncatedSse, "gemini");
    await expect(async () => {
      for await (const _ of iter) {
        // drain
      }
    }).rejects.toThrow(/closed prematurely/);
  });
});
