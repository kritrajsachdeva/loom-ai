import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);

describe("dispatcher wave computation and parallel execution", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("groups independent tasks into Wave 0 and dependent tasks into Wave 1", () => {
    const { computeWaves } = require("../src/orchestrator/dispatcher");
    const waves = computeWaves([
      {
        id: "t1",
        title: "Dedupe",
        task_type: "code",
        prompt: "code",
        depends_on: [],
      },
      {
        id: "t2",
        title: "Complexity",
        task_type: "reasoning_math",
        prompt: "math",
        depends_on: ["t1"],
      },
      {
        id: "t3",
        title: "Tweet",
        task_type: "writing",
        prompt: "tweet",
        depends_on: [],
      },
    ]);

    expect(waves).toHaveLength(2);
    expect(waves[0].map((t) => t.id)).toEqual(["t1", "t3"]);
    expect(waves[1].map((t) => t.id)).toEqual(["t2"]);
  });

  it("runs Wave 0 tasks concurrently with overlapping timestamps and passes upstream only to dependents", async () => {
    const callModelModule = require("../src/providers/call-model");
    const seenMessages = new Map();

    vi.spyOn(callModelModule, "callModel").mockImplementation(
      async ({ taskType, messages }) => {
        seenMessages.set(taskType, messages);
        await new Promise((r) => setTimeout(r, 40));
        return {
          text: `output-${taskType}`,
          provider: "groq",
          model: "mock-model",
          usage: { tokensIn: 10, tokensOut: 10, totalTokens: 20 },
          latencyMs: 40,
        };
      },
    );

    delete require.cache[require.resolve("../src/orchestrator/specialist")];
    delete require.cache[require.resolve("../src/orchestrator/dispatcher")];
    const { dispatchWaves } = require("../src/orchestrator/dispatcher");

    const events = [];
    const results = await dispatchWaves({
      subtasks: [
        {
          id: "t1",
          title: "Code",
          task_type: "code",
          prompt: "write code",
          depends_on: [],
        },
        {
          id: "t3",
          title: "Tweet",
          task_type: "writing",
          prompt: "write tweet",
          depends_on: [],
        },
        {
          id: "t2",
          title: "Complexity",
          task_type: "reasoning_math",
          prompt: "explain complexity",
          depends_on: ["t1"],
        },
      ],
      emit: (type, data) => events.push({ type, data }),
      subtaskTimeoutMs: 5000,
      dispatchDeadlineAt: Date.now() + 10000,
    });

    const t1 = results.find((r) => r.localId === "t1");
    const t3 = results.find((r) => r.localId === "t3");
    const t2 = results.find((r) => r.localId === "t2");

    // Overlapping execution window between t1 and t3
    expect(t1.startedAt).toBeLessThan(t3.finishedAt);
    expect(t3.startedAt).toBeLessThan(t1.finishedAt);
    // Wave 1 starts after t1 completes
    expect(t2.startedAt).toBeGreaterThanOrEqual(t1.finishedAt - 2);

    // t2 receives <upstream id="t1">, while t3 does not
    const mathUserMsg = seenMessages.get("reasoning_math")[1].content;
    const writingUserMsg = seenMessages.get("writing")[1].content;
    expect(mathUserMsg).toContain('<upstream id="t1">');
    expect(mathUserMsg).toContain("output-code");
    expect(writingUserMsg).not.toContain("<upstream");

    expect(events.filter((e) => e.type === "subtask_done")).toHaveLength(3);
  });

  it("isolates one subtask failure so siblings still succeed", async () => {
    const callModelModule = require("../src/providers/call-model");
    vi.spyOn(callModelModule, "callModel").mockImplementation(
      async ({ taskType }) => {
        if (taskType === "code") throw new Error("Simulated provider outage");
        return {
          text: "tweet ok",
          provider: "openrouter",
          model: "m1",
          usage: { tokensIn: 5, tokensOut: 5, totalTokens: 10 },
          latencyMs: 10,
        };
      },
    );

    delete require.cache[require.resolve("../src/orchestrator/specialist")];
    delete require.cache[require.resolve("../src/orchestrator/dispatcher")];
    const { dispatchWaves } = require("../src/orchestrator/dispatcher");

    const results = await dispatchWaves({
      subtasks: [
        {
          id: "t1",
          title: "Code",
          task_type: "code",
          prompt: "write code",
          depends_on: [],
        },
        {
          id: "t2",
          title: "Tweet",
          task_type: "writing",
          prompt: "write tweet",
          depends_on: [],
        },
      ],
    });

    expect(results.find((r) => r.localId === "t1").status).toBe("failed");
    expect(results.find((r) => r.localId === "t2").status).toBe("done");
  });

  it("marks slow subtask as timed_out when timeout expires", async () => {
    const callModelModule = require("../src/providers/call-model");
    vi.spyOn(callModelModule, "callModel").mockImplementation(
      ({ signal }) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => resolve({ text: "late", provider: "groq", model: "m" }),
            500,
          );
          signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(signal.reason || new Error("Aborted"));
          });
        }),
    );

    delete require.cache[require.resolve("../src/orchestrator/specialist")];
    delete require.cache[require.resolve("../src/orchestrator/dispatcher")];
    const { dispatchWaves } = require("../src/orchestrator/dispatcher");

    const results = await dispatchWaves({
      subtasks: [
        {
          id: "t1",
          title: "Slow",
          task_type: "general",
          prompt: "slow task",
          depends_on: [],
        },
      ],
      subtaskTimeoutMs: 30,
      dispatchDeadlineAt: Date.now() + 200,
    });

    expect(results[0].status).toBe("timed_out");
  });
});
