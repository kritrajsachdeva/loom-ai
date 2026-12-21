import { describe, it, expect, vi, afterEach } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);

async function* makeStream(chunks) {
  for (const text of chunks) {
    yield { text, usage: { tokensIn: 5, tokensOut: 5, totalTokens: 10 } };
  }
}

function loadFreshPipeline() {
  for (const mod of [
    "../src/orchestrator/run-pipeline",
    "../src/orchestrator/planner",
    "../src/orchestrator/dispatcher",
    "../src/orchestrator/specialist",
    "../src/orchestrator/merger",
  ]) {
    delete require.cache[require.resolve(mod)];
  }
  return require("../src/orchestrator/run-pipeline").runPipeline;
}

describe("runPipeline SSE event sequences", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs single mode without merge_started and streams directly from specialist", async () => {
    const callModelMod = require("../src/providers/call-model");
    vi.spyOn(callModelMod, "callModel").mockImplementation(async ({ role }) => {
      if (role === "planner") {
        return {
          text: JSON.stringify({
            mode: "single",
            subtasks: [
              {
                id: "t1",
                title: "Explain closures",
                task_type: "factual_qa",
                prompt: "Explain closures",
                depends_on: [],
              },
            ],
          }),
          provider: "groq",
          model: "p-model",
        };
      }
      return {
        stream: makeStream(["Closures ", "capture scope."]),
        provider: "gemini",
        model: "s-model",
      };
    });

    const runPipeline = loadFreshPipeline();
    const events = [];
    const run = await runPipeline({
      message: "Explain JS closures",
      conversationId: "conv-1",
      sessionId: "sess-1",
      emit: (event, data) => events.push({ event, data }),
    });

    expect(events.map((e) => e.event)).toEqual([
      "run_started",
      "plan",
      "subtask_started",
      "token",
      "token",
      "subtask_done",
      "done",
    ]);
    expect(events.some((e) => e.event === "merge_started")).toBe(false);
    expect(run.finalAnswer).toBe("Closures capture scope.");
    expect(run.degraded).toBe(false);
  });

  it("runs multi mode with waves, merge_started, streamed tokens, and done", async () => {
    const callModelMod = require("../src/providers/call-model");
    vi.spyOn(callModelMod, "callModel").mockImplementation(
      async ({ role, taskType }) => {
        if (role === "planner") {
          return {
            text: JSON.stringify({
              mode: "multi",
              subtasks: [
                {
                  id: "t1",
                  title: "Code dedupe",
                  task_type: "code",
                  prompt: "Write dedupe",
                  depends_on: [],
                },
                {
                  id: "t2",
                  title: "Tweet it",
                  task_type: "writing",
                  prompt: "Write tweet",
                  depends_on: [],
                },
              ],
            }),
            provider: "groq",
            model: "p-model",
          };
        }
        if (role === "specialist") {
          return {
            text: `Result for ${taskType}`,
            provider: "openrouter",
            model: "spec-m",
            latencyMs: 12,
          };
        }
        return {
          stream: makeStream(["Combined ", "answer"]),
          provider: "gemini",
          model: "merge-m",
        };
      },
    );

    const runPipeline = loadFreshPipeline();
    const events = [];
    const run = await runPipeline({
      message: "Code and tweet",
      conversationId: "conv-2",
      sessionId: "sess-1",
      emit: (event, data) => events.push({ event, data }),
    });

    const types = events.map((e) => e.event);
    expect(types[0]).toBe("run_started");
    expect(types[1]).toBe("plan");
    expect(types).toContain("merge_started");
    expect(types.indexOf("merge_started")).toBeGreaterThan(
      types.lastIndexOf("subtask_done"),
    );
    expect(types[types.length - 1]).toBe("done");
    expect(run.finalAnswer).toBe("Combined answer");
    expect(run.status).toBe("done");
  });

  it("returns degraded answer when merger fails in multi mode", async () => {
    const callModelMod = require("../src/providers/call-model");
    vi.spyOn(callModelMod, "callModel").mockImplementation(async ({ role }) => {
      if (role === "planner") {
        return {
          text: JSON.stringify({
            mode: "multi",
            subtasks: [
              {
                id: "t1",
                title: "Part A",
                task_type: "code",
                prompt: "A",
                depends_on: [],
              },
              {
                id: "t2",
                title: "Part B",
                task_type: "writing",
                prompt: "B",
                depends_on: [],
              },
            ],
          }),
          provider: "groq",
          model: "p-model",
        };
      }
      if (role === "specialist") {
        return {
          text: "Specialist output",
          provider: "groq",
          model: "s-m",
          latencyMs: 5,
        };
      }
      throw new Error("Merger provider down");
    });

    const runPipeline = loadFreshPipeline();
    const events = [];
    const run = await runPipeline({
      message: "Write Part A and explain Part B thoroughly",
      conversationId: "conv-3",
      sessionId: "sess-1",
      emit: (event, data) => events.push({ event, data }),
    });

    const doneEvent = events.find((e) => e.event === "done");
    expect(doneEvent.data.degraded).toBe(true);
    expect(run.degraded).toBe(true);
    expect(run.status).toBe("degraded");
    expect(run.finalAnswer).toContain("### Part A");
  });

  it("uses fallback plan when planner emits invalid JSON twice", async () => {
    const callModelMod = require("../src/providers/call-model");
    vi.spyOn(callModelMod, "callModel").mockImplementation(async ({ role }) => {
      if (role === "planner") {
        return { text: "invalid json!", provider: "groq", model: "p-model" };
      }
      return {
        stream: makeStream(["Fallback handled!"]),
        provider: "groq",
        model: "gen-m",
      };
    });

    const runPipeline = loadFreshPipeline();
    const events = [];
    const run = await runPipeline({
      message: "Compare REST and GraphQL trade-offs for a multi-tenant API",
      conversationId: "conv-4",
      sessionId: "sess-1",
      emit: (event, data) => events.push({ event, data }),
    });

    expect(run.plannerSource).toBe("fallback");
    expect(run.mode).toBe("single");
    expect(events[events.length - 1].event).toBe("done");
  });

  it("skips planner call for very short messages with no attachments", async () => {
    const callModelMod = require("../src/providers/call-model");
    const spy = vi
      .spyOn(callModelMod, "callModel")
      .mockImplementation(async ({ role }) => {
        if (role === "planner") {
          throw new Error("Planner should be skipped for short greetings");
        }
        return {
          stream: makeStream(["Hi there!"]),
          provider: "groq",
          model: "openai/gpt-oss-20b",
        };
      });

    const runPipeline = loadFreshPipeline();
    const run = await runPipeline({
      message: "hi",
      conversationId: "conv-5",
      sessionId: "sess-1",
      emit: () => {},
    });

    expect(run.plannerSource).toBe("shortcut");
    expect(run.mode).toBe("single");
    expect(run.finalAnswer).toBe("Hi there!");
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
