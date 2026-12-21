import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);

describe("files extraction endpoint and header quota tracking", () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    process.env.NODE_ENV = "test";
    process.env.GROQ_API_KEY = "g-key";
    process.env.OPENROUTER_API_KEY = "o-key";
    const { validateEnv } = require("../src/config/env");
    validateEnv({ force: true });

    const { setTokenVerifier } = require("../src/middleware/auth");
    setTokenVerifier(async (token) => ({
      userId: token,
      email: `${token}@example.com`,
      name: token,
    }));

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

  it("extracts markdown and xml files via /api/files/extract", async () => {
    const form = new FormData();
    form.append(
      "files",
      new Blob(["# Hello\nWorld"], { type: "text/markdown" }),
      "notes.md",
    );
    form.append(
      "files",
      new Blob(["<root><item>1</item></root>"], { type: "application/xml" }),
      "data.xml",
    );

    const res = await fetch(`${baseUrl}/api/files/extract`, {
      method: "POST",
      headers: { Authorization: "Bearer user-files-test-1234" },
      body: form,
    });

    const json = await res.json();
    expect(res.status).toBe(200);
    expect(res.headers.get("ratelimit-limit")).toBeTruthy();
    expect(json.success).toBe(true);
    expect(json.data.files).toHaveLength(2);
    expect(json.data.files[0].previewFormat).toBe("markdown");
    expect(json.data.files[0].textContent).toContain("# Hello");
    expect(json.data.files[1].previewFormat).toBe("xml");
  });

  it("parses Groq compound rate-limit headers into remainingRequests and resetAt", () => {
    const { limiter } = require("../src/providers/limiter");
    limiter.resetAll();

    limiter.recordSuccess("groq", {
      headers: new Headers({
        "x-ratelimit-limit-requests": "100",
        "x-ratelimit-remaining-requests": "70",
        "x-ratelimit-reset-requests": "7h12m0s",
        "x-ratelimit-limit-tokens": "8000",
        "x-ratelimit-remaining-tokens": "7923",
        "x-ratelimit-reset-tokens": "577ms",
      }),
    });

    const statuses = limiter.getProviderStatuses();
    expect(statuses.groq.rpd).toBe(100);
    expect(statuses.groq.remainingRequests).toBe(70);
    expect(statuses.groq.requestsToday).toBe(30);
    expect(statuses.groq.remainingTokens).toBe(7923);
    expect(statuses.groq.quotaSource).toBe("provider_headers");
    expect(statuses.groq.rpm).toBe(10); // RPM from config was not overwritten by daily cap
  });

  it("condenses large multi-page PDF attachments across page markers and formats user preferences", () => {
    const {
      formatAttachmentBody,
      buildSpecialistMessages,
    } = require("../src/prompts/specialists/format-upstream");
    const pages = Array.from(
      { length: 50 },
      (_, idx) =>
        `--- Page ${idx + 1} ---\nTopic ${idx + 1} summary details ${"x".repeat(700)}`,
    );
    const condensed = formatAttachmentBody(pages.join("\n\n"));

    expect(condensed.length).toBeLessThanOrEqual(24200);
    expect(condensed).toContain("--- Page 1 ---");
    expect(condensed).toContain("--- Page 25 ---");
    expect(condensed).toContain("--- Page 50 ---");

    const msgs = buildSpecialistMessages({
      systemRules: "Be helpful.",
      prompt: "Summarize this",
      history: [
        { role: "assistant", content: `${"A".repeat(4200)}END_MARKER` },
      ],
      customInstructions: "Keep explanations concise.",
    });
    expect(msgs[1].content).toContain("<user_preferences>");
    expect(msgs[1].content).toContain("Keep explanations concise.");
    expect(msgs[1].content).toContain("END_MARKER");
  });

  it("generates a valid downloadable PDF via POST /api/files/pdf", async () => {
    const res = await fetch(`${baseUrl}/api/files/pdf`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer user-files-test-1234",
      },
      body: JSON.stringify({
        title: "Java Viva One Page Summary",
        content:
          "# Java Viva Summary\n\n- **JVM**: Executes bytecode.\n- **JRE**: JVM + core libraries.",
        onePage: true,
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/pdf");
    const bytes = new Uint8Array(await res.arrayBuffer());
    const header = new TextDecoder().decode(bytes.slice(0, 5));
    expect(header).toBe("%PDF-");
  });

  it("supports themed styled PDF generation with tables, code blocks, and quotes via POST /api/files/pdf", async () => {
    const res = await fetch(`${baseUrl}/api/files/pdf`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer user-files-test-1234",
      },
      body: JSON.stringify({
        title: "Executive Brief",
        theme: "midnight",
        onePage: false,
        content: [
          "# Core Overview",
          "",
          "> Key architectural takeaway in bold **Loom AI** format.",
          "",
          "| Component | Role | Status |",
          "| --- | --- | --- |",
          "| Planner | DAG Builder | Ready |",
          "",
          "```java",
          "public class Main { public static void main(String[] args) {} }",
          "```",
        ].join("\n"),
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/pdf");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1000);
  });

  it("parses bold-wrapped inline code spans cleanly without literal asterisks or backticks", () => {
    const { parseInlineRuns } = require("../src/utils/pdf-builder");
    const runs = parseInlineRuns(
      "**`public static void main(String[] args)`**: Entry point",
    );
    expect(runs).toEqual([
      { text: "public static void main(String[] args)", style: "code" },
      { text: ": Entry point", style: "normal" },
    ]);
  });

  it("auto-fits ~500-word summary into 1 page when onePage is true and preserves 1-decimal Cloudflare %", async () => {
    const { PDFParse } = require("pdf-parse");
    const { buildPdfBuffer } = require("../src/utils/pdf-builder");
    const { limiter } = require("../src/providers/limiter");

    const longSummary = Array.from(
      { length: 8 },
      (_, idx) =>
        `## Unit ${idx + 1}: Core Java Concepts\n- **Point A:** Understanding syntax, types, and runtime execution carefully in exams.\n- **Point B:** Comparing arrays, collections, exception blocks, and stream pipelines.`,
    ).join("\n\n");

    const pdfBuf = await buildPdfBuffer({
      title: "Java Viva One Page Brief",
      markdown: longSummary,
      onePage: true,
    });
    const parser = new PDFParse({ data: pdfBuf });
    const parsed = await parser.getText();
    await parser.destroy();
    expect(parsed.total).toBe(1);

    limiter.resetAll();
    limiter.recordSuccess("cloudflare", {
      headers: new Headers({ "cf-ai-neurons": "21.64" }),
    });
    expect(limiter.getProviderStatuses().cloudflare.remainingPct).toBe(99.8);

    // Ensure providers without x-ratelimit-* headers do not get 0/0 headerQuota or phantom cooldowns
    await limiter.runWithSlot("gemini", async () => "ok");
    limiter.recordSuccess("gemini", {
      headers: new Headers(),
      model: "gemini-3.5-flash-lite",
    });
    const gemStatus = limiter.getProviderStatuses().gemini;
    expect(gemStatus.requestsToday).toBe(1);
    expect(gemStatus.cooldownRemainingMs).toBe(0);
    expect(gemStatus.status).toBe("ready");
  });

  it("trims oversized content to fit requested targetPages while keeping headings and list items intact across page breaks", async () => {
    const { PDFParse } = require("pdf-parse");
    const {
      buildPdfWithMeta,
      parseRequestedPdfPages,
    } = require("../src/utils/pdf-builder");

    expect(parseRequestedPdfPages("make a 1-page pdf")).toBe(1);
    expect(parseRequestedPdfPages("create a two page summary pdf")).toBe(2);
    expect(parseRequestedPdfPages("generate a 3 pages report")).toBe(3);
    expect(parseRequestedPdfPages("summarize this")).toBeNull();

    // Very long markdown that cannot fit on 1 page by shrinking alone (~2000 words)
    const oversized = Array.from(
      { length: 45 },
      (_, idx) =>
        `## Section ${idx + 1}: Architecture Module\n- Bullet item ${idx + 1} explains synchronization, memory safety, locks, queues, retries, and backpressure across workers in detail.`,
    ).join("\n\n");

    const onePageRes = await buildPdfWithMeta({
      title: "Oversized Brief",
      markdown: oversized,
      targetPages: 1,
    });
    expect(onePageRes.pageCount).toBe(1);
    const p1 = new PDFParse({ data: onePageRes.buffer });
    const parsed1 = await p1.getText();
    await p1.destroy();
    expect(parsed1.total).toBe(1);
    expect(parsed1.text).toContain("Trimmed to fit 1 page.");

    const twoPageRes = await buildPdfWithMeta({
      title: "Two Page Brief",
      markdown: oversized,
      targetPages: 2,
    });
    expect(twoPageRes.pageCount).toBeLessThanOrEqual(2);

    // Ensure multi-line list item is never split across a page boundary
    const boundaryDoc = Array.from({ length: 42 }, (_, idx) =>
      idx === 21
        ? `- UNIQUE_ITEM_BOUNDARY_START: ${"markerword ".repeat(34)} UNIQUE_ITEM_BOUNDARY_END`
        : `- Standard row ${idx + 1}: concise summary point with normal wrapping across lines of text on page one for boundary testing.`,
    ).join("\n\n");

    const multiRes = await buildPdfWithMeta({
      title: "Boundary Integrity Test",
      markdown: boundaryDoc,
    });
    const pm = new PDFParse({ data: multiRes.buffer });
    const parsedMulti = await pm.getText();
    await pm.destroy();
    expect(parsedMulti.pages.length).toBeGreaterThanOrEqual(2);
    const pageWithStart = parsedMulti.pages.findIndex((p) =>
      p.text.includes("UNIQUE_ITEM_BOUNDARY_START"),
    );
    const pageWithEnd = parsedMulti.pages.findIndex((p) =>
      p.text.includes("UNIQUE_ITEM_BOUNDARY_END"),
    );
    expect(pageWithStart).toBeGreaterThanOrEqual(0);
    expect(pageWithEnd).toBe(pageWithStart);
  });

  it("tracks streaming Cloudflare neurons, keeps Groq per-model sliding resets across UTC midnight, and syncs OpenRouter external quota", () => {
    const { limiter } = require("../src/providers/limiter");
    limiter.resetAll();

    // Streaming Cloudflare passes usage.neurons without cf-ai-neurons header
    limiter.recordSuccess("cloudflare", {
      headers: new Headers(),
      usage: { tokensIn: 68, tokensOut: 5, totalTokens: 73, neurons: 12.5 },
      model: "@cf/openai/gpt-oss-20b",
    });
    let statuses = limiter.getProviderStatuses();
    expect(statuses.cloudflare.neuronsToday).toBe(12.5);
    expect(statuses.cloudflare.tokensToday).toBe(73);
    expect(statuses.cloudflare.remainingPct).toBe(99.9);
    expect(statuses.cloudflare.quotaSource).toBe("neuron_meter");

    // Groq 20b and 120b with distinct sliding reset windows
    limiter.recordSuccess("groq", {
      model: "openai/gpt-oss-20b",
      headers: new Headers({
        "x-ratelimit-limit-requests": "100",
        "x-ratelimit-remaining-requests": "65",
        "x-ratelimit-reset-requests": "8h0m0s",
      }),
    });
    limiter.recordSuccess("groq", {
      model: "openai/gpt-oss-120b",
      headers: new Headers({
        "x-ratelimit-limit-requests": "100",
        "x-ratelimit-remaining-requests": "0",
        "x-ratelimit-reset-requests": "1h0m0s",
      }),
    });

    // 120b is exhausted right now, while 20b still has quota
    expect(limiter.canUse("groq", Date.now(), "openai/gpt-oss-120b").ok).toBe(
      false,
    );
    expect(limiter.canUse("groq", Date.now(), "openai/gpt-oss-20b").ok).toBe(
      true,
    );

    // Advance past UTC nextResetAt (when 120b also expired after 2h), 120b resets to 100/100 rather than vanishing
    const groqState = limiter.states.get("groq");
    const after120bReset =
      Date.parse(groqState.byModel["openai/gpt-oss-120b"].resetAt) + 1000;
    limiter._rolloverIfNeeded(groqState, after120bReset);
    expect(groqState.byModel["openai/gpt-oss-120b"].remaining).toBe(100);
    expect(groqState.byModel["openai/gpt-oss-120b"].limit).toBe(100);

    // Sync OpenRouter external key quota directly into limiter
    limiter.syncExternalQuota("openrouter", {
      rpd: 50,
      requestsToday: 12,
      remainingRequests: 38,
      isFreeTier: true,
    });
    statuses = limiter.getProviderStatuses();
    expect(statuses.openrouter.remainingRequests).toBe(38);
    expect(statuses.openrouter.remainingPct).toBe(76);
    expect(statuses.openrouter.quotaSource).toBe("provider_api");
  });
});
