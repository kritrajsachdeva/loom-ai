import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { validatePlan } = require("../src/orchestrator/plan-schema");

describe("plan-schema validation", () => {
  it("accepts a valid single-mode plan", () => {
    const res = validatePlan({
      mode: "single",
      subtasks: [
        {
          id: "t1",
          title: "Write sort helper",
          task_type: "code",
          prompt: "Write a quick sort function in JS.",
          depends_on: [],
        },
      ],
    });
    expect(res.ok).toBe(true);
  });

  it("accepts a valid multi-mode DAG plan", () => {
    const res = validatePlan({
      mode: "multi",
      subtasks: [
        {
          id: "t1",
          title: "Write code",
          task_type: "code",
          prompt: "Code it",
          depends_on: [],
        },
        {
          id: "t2",
          title: "Analyze",
          task_type: "reasoning_math",
          prompt: "Analyze",
          depends_on: ["t1"],
        },
        {
          id: "t3",
          title: "Tweet",
          task_type: "writing",
          prompt: "Write tweet",
          depends_on: [],
        },
      ],
    });
    expect(res.ok).toBe(true);
  });

  it("rejects dependency cycles", () => {
    const res = validatePlan({
      mode: "multi",
      subtasks: [
        {
          id: "t1",
          title: "A",
          task_type: "code",
          prompt: "A",
          depends_on: ["t2"],
        },
        {
          id: "t2",
          title: "B",
          task_type: "writing",
          prompt: "B",
          depends_on: ["t1"],
        },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/cycle/i);
  });

  it("rejects too many subtasks", () => {
    const subtasks = Array.from({ length: 6 }, (_, i) => ({
      id: `t${i + 1}`,
      title: `Task ${i + 1}`,
      task_type: "general",
      prompt: "Do something",
      depends_on: [],
    }));
    const res = validatePlan({ mode: "multi", subtasks }, 5);
    expect(res.ok).toBe(false);
  });

  it("rejects unknown task_type", () => {
    const res = validatePlan({
      mode: "single",
      subtasks: [
        {
          id: "t1",
          title: "Bad type",
          task_type: "image_gen",
          prompt: "Draw cat",
          depends_on: [],
        },
      ],
    });
    expect(res.ok).toBe(false);
  });

  it("rejects bad depends_on reference", () => {
    const res = validatePlan({
      mode: "multi",
      subtasks: [
        {
          id: "t1",
          title: "A",
          task_type: "code",
          prompt: "A",
          depends_on: ["t99"],
        },
        {
          id: "t2",
          title: "B",
          task_type: "writing",
          prompt: "B",
          depends_on: [],
        },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unknown id/i);
  });

  it("rejects single mode with 2 subtasks", () => {
    const res = validatePlan({
      mode: "single",
      subtasks: [
        {
          id: "t1",
          title: "A",
          task_type: "code",
          prompt: "A",
          depends_on: [],
        },
        {
          id: "t2",
          title: "B",
          task_type: "writing",
          prompt: "B",
          depends_on: [],
        },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/single mode/i);
  });
});

describe("planner retry and fallback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retries once with validation error then succeeds", async () => {
    const callModelModule = require("../src/providers/call-model");
    const spy = vi
      .spyOn(callModelModule, "callModel")
      .mockResolvedValueOnce({
        text: "not valid json",
        provider: "groq",
        model: "m1",
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          mode: "single",
          subtasks: [
            {
              id: "t1",
              title: "Explain HTTP",
              task_type: "factual_qa",
              prompt: "Explain HTTP",
              depends_on: [],
            },
          ],
        }),
        provider: "groq",
        model: "m1",
      });

    // Clear require cache for planner so it picks up the spied callModel if needed
    delete require.cache[require.resolve("../src/orchestrator/planner")];
    const { createPlan } = require("../src/orchestrator/planner");

    const result = await createPlan({ message: "Explain HTTP" });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(result.plannerSource).toBe("llm");
    expect(result.plan.subtasks[0].task_type).toBe("factual_qa");
  });

  it("falls back to single general plan after retry also fails", async () => {
    const callModelModule = require("../src/providers/call-model");
    vi.spyOn(callModelModule, "callModel").mockResolvedValue({
      text: '{"mode":"single","subtasks":[{"id":"t1","title":"Bad","task_type":"bogus","prompt":"x"}]}',
      provider: "groq",
      model: "m1",
    });

    delete require.cache[require.resolve("../src/orchestrator/planner")];
    const { createPlan } = require("../src/orchestrator/planner");

    const result = await createPlan({ message: "Hello world" });
    expect(result.plannerSource).toBe("fallback");
    expect(result.plan.mode).toBe("single");
    expect(result.plan.subtasks[0].task_type).toBe("general");
    expect(result.plan.subtasks[0].prompt).toBe("Hello world");
  });
});
