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

    const { createApp } = require("../src/app");
    const app = createApp({ dbPath: ":memory:" });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
    const { closeDb } = require("../src/db/db");
    closeDb();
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
      headers: { "X-Session-Id": "session-files-test-1234" },
      body: form,
    });

    const json = await res.json();
    expect(res.status).toBe(200);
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
        "X-Session-Id": "session-files-test-1234",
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
        "X-Session-Id": "session-files-test-1234",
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
});
