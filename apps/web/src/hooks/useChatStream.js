import { useState, useRef, useCallback } from "react";
import { apiUrl } from "../lib/apiClient";
import { getSessionId } from "../lib/session";
import { streamSse } from "../lib/sseParser";

export function useChatStream({ onRunComplete, onArtifact } = {}) {
  const [messages, setMessages] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [pipelineStage, setPipelineStage] = useState("idle");
  const [activityRun, setActivityRun] = useState(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const abortRef = useRef(null);

  const resetChat = useCallback(() => {
    abortRef.current?.abort();
    setActiveConversationId(null);
    setMessages([]);
    setPipelineStage("idle");
    setActivityRun(null);
    setIsStreaming(false);
  }, []);

  const loadMessages = useCallback(
    (conversationId, loadedMessages, latestRunSummary = null) => {
      abortRef.current?.abort();
      setActiveConversationId(conversationId);
      setMessages(
        (loadedMessages || []).map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          attachments: m.attachments || [],
          runId: m.run_id || null,
          runMode: m.run_mode || null,
          subtaskCount: m.subtask_count || 0,
          latencyMs: m.run_latency_ms || null,
          degraded: Boolean(m.run_degraded),
          rating: m.rating ?? null,
          timestamp: m.created_at,
        })),
      );
      setPipelineStage("idle");
      setActivityRun(latestRunSummary);
      setIsStreaming(false);
    },
    [],
  );

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
    setIsStreaming(false);
    setPipelineStage("stopped");
    setMessages((prev) =>
      prev.map((m) =>
        m.isStreaming
          ? {
              ...m,
              isStreaming: false,
              content: m.content || "*(Generation stopped)*",
            }
          : m,
      ),
    );
    setActivityRun((prev) =>
      prev
        ? {
            ...prev,
            subtasks: (prev.subtasks || []).map((s) =>
              s.status === "running" || s.status === "queued"
                ? { ...s, status: "stopped" }
                : s,
            ),
          }
        : prev,
    );
  }, []);

  const runStreamIntoAssistant = useCallback(
    async ({
      assistantId,
      message,
      attachments = [],
      regenerate = false,
      editMessageId = null,
      modePreference = "auto",
      customInstructions = "",
    }) => {
      setIsStreaming(true);
      setPipelineStage("planning");
      setActivityRun({
        runId: null,
        mode: null,
        subtasks: [],
        latencyMs: null,
        degraded: false,
      });

      const controller = new AbortController();
      abortRef.current = controller;

      let resolvedConvId = activeConversationId;
      let resolvedRunId = null;

      try {
        await streamSse({
          url: apiUrl("/api/chat"),
          headers: { "X-Session-Id": getSessionId() },
          body: {
            ...(activeConversationId
              ? { conversationId: activeConversationId }
              : {}),
            message,
            attachments,
            regenerate,
            ...(editMessageId ? { editMessageId } : {}),
            modePreference,
            ...(customInstructions?.trim()
              ? { customInstructions: customInstructions.trim() }
              : {}),
          },
          signal: controller.signal,
          onEvent: (event, data) => {
            if (event === "run_started") {
              resolvedConvId = data.conversationId;
              resolvedRunId = data.runId;
              setActiveConversationId(data.conversationId);
              setActivityRun((prev) => ({
                ...(prev || {}),
                runId: data.runId,
              }));
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        runId: data.runId,
                        liveStatus: "Thinking through your request...",
                      }
                    : m,
                ),
              );
            } else if (event === "plan") {
              setPipelineStage("running");
              const initialSubtasks = (data.subtasks || []).map((s) => ({
                ...s,
                status: "queued",
                provider: null,
                model: null,
                latencyMs: null,
                error: null,
              }));
              const firstTitle = initialSubtasks[0]?.title;
              setActivityRun((prev) => ({
                ...(prev || {}),
                mode: data.mode,
                subtasks: initialSubtasks,
              }));
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        runMode: data.mode,
                        subtaskCount: initialSubtasks.length,
                        liveSteps: initialSubtasks,
                        liveStatus: firstTitle
                          ? `${firstTitle}...`
                          : "Working on your request...",
                      }
                    : m,
                ),
              );
            } else if (event === "subtask_started") {
              setActivityRun((prev) =>
                prev
                  ? {
                      ...prev,
                      subtasks: prev.subtasks.map((s) =>
                        s.id === data.id
                          ? {
                              ...s,
                              status: "running",
                              provider: data.provider,
                              model: data.model,
                            }
                          : s,
                      ),
                    }
                  : prev,
              );
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantId) return m;
                  const steps = (m.liveSteps || []).map((s) =>
                    s.id === data.id
                      ? {
                          ...s,
                          status: "running",
                          provider: data.provider,
                          model: data.model,
                        }
                      : s,
                  );
                  const activeStep = steps.find((s) => s.id === data.id);
                  return {
                    ...m,
                    liveSteps: steps,
                    liveStatus: activeStep?.title
                      ? `${activeStep.title}...`
                      : m.liveStatus,
                  };
                }),
              );
            } else if (event === "subtask_done") {
              setActivityRun((prev) =>
                prev
                  ? {
                      ...prev,
                      subtasks: prev.subtasks.map((s) =>
                        s.id === data.id
                          ? {
                              ...s,
                              status: "done",
                              provider: data.provider,
                              model: data.model,
                              latencyMs: data.latencyMs,
                            }
                          : s,
                      ),
                    }
                  : prev,
              );
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantId) return m;
                  const steps = (m.liveSteps || []).map((s) =>
                    s.id === data.id
                      ? {
                          ...s,
                          status: "done",
                          provider: data.provider,
                          model: data.model,
                          latencyMs: data.latencyMs,
                        }
                      : s,
                  );
                  const nextRunning = steps.find((s) => s.status === "running");
                  return {
                    ...m,
                    liveSteps: steps,
                    liveStatus: nextRunning?.title
                      ? `${nextRunning.title}...`
                      : m.liveStatus,
                  };
                }),
              );
            } else if (event === "subtask_failed") {
              setActivityRun((prev) =>
                prev
                  ? {
                      ...prev,
                      subtasks: prev.subtasks.map((s) =>
                        s.id === data.id
                          ? { ...s, status: "failed", error: data.error }
                          : s,
                      ),
                    }
                  : prev,
              );
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        liveSteps: (m.liveSteps || []).map((s) =>
                          s.id === data.id
                            ? { ...s, status: "failed", error: data.error }
                            : s,
                        ),
                      }
                    : m,
                ),
              );
            } else if (event === "merge_started") {
              setPipelineStage("merging");
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, liveStatus: "Weaving final answer..." }
                    : m,
                ),
              );
            } else if (event === "status_phase") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId && data?.label
                    ? { ...m, liveStatus: data.label }
                    : m,
                ),
              );
            } else if (event === "artifact" && data?.file) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        attachments: [...(m.attachments || []), data.file],
                      }
                    : m,
                ),
              );
              onArtifact?.(data.file);
            } else if (event === "token") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, content: `${m.content}${data.text || ""}` }
                    : m,
                ),
              );
            } else if (event === "done") {
              setPipelineStage("done");
              setActivityRun((prev) => ({
                ...(prev || {}),
                runId: data.runId || resolvedRunId,
                latencyMs: data.latencyMs,
                degraded: Boolean(data.degraded),
              }));
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        isStreaming: false,
                        isError: false,
                        liveStatus: null,
                        runId: data.runId || resolvedRunId,
                        latencyMs: data.latencyMs,
                        degraded: Boolean(data.degraded),
                      }
                    : m,
                ),
              );
              onRunComplete?.(resolvedConvId);
            } else if (event === "error") {
              setPipelineStage("error");
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantId) return m;
                  const hasPartial = Boolean(
                    m.content && m.content.trim().length > 0,
                  );
                  if (hasPartial) {
                    return {
                      ...m,
                      isStreaming: false,
                      isError: false,
                      degraded: true,
                      liveStatus: null,
                    };
                  }
                  return {
                    ...m,
                    isStreaming: false,
                    isError: true,
                    liveStatus: null,
                    content:
                      data.message || "Something went wrong. Please try again.",
                  };
                }),
              );
            }
          },
        });
      } catch (err) {
        if (err.name !== "AbortError") {
          const isNetworkErr =
            err instanceof TypeError ||
            /failed to fetch|networkerror/i.test(err.message || "");
          const friendlyMessage = isNetworkErr
            ? "Could not reach the Loom AI server. Make sure the backend is running on port 3001 and try again."
            : err.message || "Failed to reach the Loom AI server.";
          setPipelineStage("error");
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    isStreaming: false,
                    isError: true,
                    content: friendlyMessage,
                  }
                : m,
            ),
          );
        }
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
      }
    },
    [activeConversationId, onArtifact, onRunComplete],
  );

  const sendMessage = useCallback(
    async (
      text,
      attachments = [],
      modePreference = "auto",
      customInstructions = "",
    ) => {
      const trimmed = text.trim();
      if ((!trimmed && attachments.length === 0) || isStreaming) return;
      const effectiveMessage =
        trimmed ||
        `Please analyze the attached file(s): ${attachments.map((a) => a.name).join(", ")}`;

      const userId = `user-${Date.now()}`;
      const assistantId = `assistant-${Date.now() + 1}`;
      const nowIso = new Date().toISOString();

      setMessages((prev) => [
        ...prev,
        {
          id: userId,
          role: "user",
          content: effectiveMessage,
          attachments,
          timestamp: nowIso,
        },
        {
          id: assistantId,
          role: "assistant",
          content: "",
          attachments: [],
          liveStatus: "Thinking through your request...",
          liveSteps: [],
          timestamp: nowIso,
          isStreaming: true,
        },
      ]);

      await runStreamIntoAssistant({
        assistantId,
        message: effectiveMessage,
        attachments,
        modePreference,
        customInstructions,
      });
    },
    [isStreaming, runStreamIntoAssistant],
  );

  const regenerateAssistant = useCallback(
    async (assistantId, modePreference = "auto", customInstructions = "") => {
      if (isStreaming) return;
      const idx = messages.findIndex((m) => m.id === assistantId);
      if (idx <= 0) return;

      // Locate preceding user message
      let userMsg = null;
      for (let i = idx - 1; i >= 0; i -= 1) {
        if (messages[i].role === "user") {
          userMsg = messages[i];
          break;
        }
      }
      if (!userMsg) return;

      const isLastTurn = idx === messages.length - 1;
      const nowIso = new Date().toISOString();

      if (isLastTurn) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: "",
                  attachments: [],
                  liveStatus: "Thinking through your request...",
                  liveSteps: [],
                  isStreaming: true,
                  isError: false,
                  rating: null,
                  latencyMs: null,
                  timestamp: nowIso,
                }
              : m,
          ),
        );
        await runStreamIntoAssistant({
          assistantId,
          message: userMsg.content,
          attachments: userMsg.attachments || [],
          regenerate: true,
          modePreference,
          customInstructions,
        });
      } else {
        // Regenerating an earlier assistant turn truncates subsequent turns cleanly like ChatGPT/Claude
        const targetIndex = messages.findIndex((m) => m.id === userMsg.id);
        const newAssistantId = `assistant-${Date.now() + 1}`;
        setMessages((prev) => [
          ...prev.slice(0, targetIndex + 1),
          {
            id: newAssistantId,
            role: "assistant",
            content: "",
            attachments: [],
            liveStatus: "Thinking through your request...",
            liveSteps: [],
            timestamp: nowIso,
            isStreaming: true,
          },
        ]);
        await runStreamIntoAssistant({
          assistantId: newAssistantId,
          message: userMsg.content,
          attachments: userMsg.attachments || [],
          editMessageId: userMsg.id,
          modePreference,
          customInstructions,
        });
      }
    },
    [isStreaming, messages, runStreamIntoAssistant],
  );

  const editUserMessage = useCallback(
    async (
      userMessageId,
      newContent,
      modePreference = "auto",
      customInstructions = "",
    ) => {
      const trimmed = newContent.trim();
      if (!trimmed || isStreaming) return;
      const idx = messages.findIndex((m) => m.id === userMessageId);
      if (idx === -1) return;

      const target = messages[idx];
      const assistantId = `assistant-${Date.now() + 1}`;
      const nowIso = new Date().toISOString();

      setMessages((prev) => [
        ...prev.slice(0, idx),
        { ...target, content: trimmed, timestamp: nowIso },
        {
          id: assistantId,
          role: "assistant",
          content: "",
          attachments: [],
          liveStatus: "Thinking through your request...",
          liveSteps: [],
          timestamp: nowIso,
          isStreaming: true,
        },
      ]);

      await runStreamIntoAssistant({
        assistantId,
        message: trimmed,
        attachments: target.attachments || [],
        editMessageId: userMessageId,
        modePreference,
        customInstructions,
      });
    },
    [isStreaming, messages, runStreamIntoAssistant],
  );

  const updateMessageRating = useCallback((runId, rating) => {
    setMessages((prev) =>
      prev.map((m) => (m.runId === runId ? { ...m, rating } : m)),
    );
  }, []);

  return {
    messages,
    activeConversationId,
    pipelineStage,
    activityRun,
    isStreaming,
    sendMessage,
    regenerateAssistant,
    editUserMessage,
    stopGeneration,
    resetChat,
    loadMessages,
    updateMessageRating,
  };
}
