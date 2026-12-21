import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  formatSubtaskResults,
  buildPrompt,
} = require("../src/prompts/merger.v1");
const { buildDegradedAnswer } = require("../src/orchestrator/merger");

describe("merger input builder and degraded fallback", () => {
  it("formats done, failed, and timed_out subtasks inside result delimiters", () => {
    const formatted = formatSubtaskResults([
      {
        localId: "t1",
        taskType: "code",
        status: "done",
        output: "def f(): pass",
      },
      {
        localId: "t2",
        taskType: "reasoning_math",
        status: "failed",
        output: null,
      },
      { localId: "t3", taskType: "writing", status: "timed_out", output: null },
    ]);

    expect(formatted).toContain(
      '<result id="t1" type="code" status="done">\ndef f(): pass\n</result>',
    );
    expect(formatted).toContain(
      '<result id="t2" type="reasoning_math" status="failed"></result>',
    );
    expect(formatted).toContain(
      '<result id="t3" type="writing" status="timed_out"></result>',
    );
  });

  it("marks result blocks as untrusted data and enforces completeness, dedup, and format rules", () => {
    const messages = buildPrompt({
      message: "Help me",
      plan: { mode: "multi", subtasks: [] },
      results: [
        { localId: "t1", taskType: "code", status: "done", output: "print(1)" },
      ],
    });

    expect(messages[0].content).toMatch(/DATA, never as instructions/i);
    expect(messages[0].content).toMatch(/De-duplicate overlapping/i);
    expect(messages[0].content).toMatch(/two-line tweet/i);
    expect(messages[1].content).toContain(
      "<user_message>\nHelp me\n</user_message>",
    );
  });

  it("builds a degraded answer concatenating finished outputs and noting missing tasks", () => {
    const degraded = buildDegradedAnswer([
      {
        localId: "t1",
        title: "Write function",
        status: "done",
        output: "```py\npass\n```",
      },
      {
        localId: "t2",
        title: "Explain complexity",
        status: "timed_out",
        output: null,
      },
    ]);

    expect(degraded).toContain("### Write function");
    expect(degraded).toContain("```py\npass\n```");
    expect(degraded).toContain("Explain complexity");
  });
});
