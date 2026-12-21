import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { repairJson } = require("../src/utils/json-repair");

describe("json-repair utility", () => {
  it("strips markdown json fences and trailing commas", () => {
    const raw =
      '```json\n{"mode": "single", "subtasks": [{"id": "t1",}],}\n```';
    const parsed = repairJson(raw);
    expect(parsed.mode).toBe("single");
    expect(parsed.subtasks[0].id).toBe("t1");
  });

  it("repairs a response truncated inside a string value", () => {
    const truncated =
      '{"actions":[{"action":"create","path":"script.js","content":"const template = `value: ${item}`;\\nfunction init() { return { ready: true }; }\\nconsole.log(\\"incomplete';
    const result = repairJson(truncated);
    expect(result.actions[0].path).toBe("script.js");
    expect(result.actions[0].content).toMatch(/console\.log/);
  });

  it("preserves comma-plus-brace text inside string literals", () => {
    const result = repairJson('{"actions":[{"content":"literal ,} text"}]}');
    expect(result.actions[0].content).toBe("literal ,} text");
  });

  it("does not strip inner code fences embedded inside JSON string fields", () => {
    const raw = JSON.stringify({
      mode: "single",
      subtasks: [
        {
          id: "t1",
          title: "Remove comments from Python code",
          task_type: "code",
          prompt: "Remove comments from:\n```python\n# comment\nprint(1)\n```",
          depends_on: [],
        },
      ],
    });
    const parsed = repairJson(raw);
    expect(parsed.mode).toBe("single");
    expect(parsed.subtasks[0].task_type).toBe("code");
    expect(parsed.subtasks[0].prompt).toContain("```python");
  });

  it("throws when input contains no JSON", () => {
    expect(() => repairJson("not json at all")).toThrow();
  });
});
