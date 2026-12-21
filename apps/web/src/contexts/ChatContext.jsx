import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useEffect,
  useRef,
} from "react";
import { useChatStream } from "../hooks/useChatStream";
import { useConversations } from "../hooks/useConversations";
import { getRunTrace, submitFeedback } from "../lib/apiClient";
import { useUI } from "./UIContext";

const ChatContext = createContext(null);

const CUSTOM_INSTRUCTIONS_KEY = "loom-custom-instructions";

function getConversationIdFromPath(pathname = "") {
  const match = String(pathname || "").match(/^\/chat\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function syncBrowserUrl(convId, { replace = false } = {}) {
  if (typeof window === "undefined") return;
  const target = convId ? `/chat/${encodeURIComponent(convId)}` : "/";
  if (window.location.pathname === target) return;
  if (replace) {
    window.history.replaceState({ conversationId: convId || null }, "", target);
  } else {
    window.history.pushState({ conversationId: convId || null }, "", target);
  }
}

export function ChatProvider({ children }) {
  const { showToast, setPreviewItem, openPreview } = useUI();
  const [promptText, setPromptText] = useState("");
  const [attachments, setAttachments] = useState([]);
  const [modePreference, setModePreference] = useState("auto"); // 'auto' | 'single' | 'multi'
  const [customInstructions, setCustomInstructionsState] = useState(() => {
    try {
      return localStorage.getItem(CUSTOM_INSTRUCTIONS_KEY) || "";
    } catch {
      return "";
    }
  });
  const [conversationStatus, setConversationStatus] = useState("idle");

  const setCustomInstructions = useCallback((value) => {
    const clipped = String(value || "").slice(0, 1500);
    setCustomInstructionsState(clipped);
    try {
      if (clipped.trim()) {
        localStorage.setItem(CUSTOM_INSTRUCTIONS_KEY, clipped);
      } else {
        localStorage.removeItem(CUSTOM_INSTRUCTIONS_KEY);
      }
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, []);

  const {
    conversations,
    total: totalConversations,
    hasMore: hasMoreConversations,
    loadingMore: loadingMoreConversations,
    status: conversationsListStatus,
    refresh: refreshConversations,
    loadMore: loadMoreConversations,
    loadById,
    renameById,
    pinById,
    removeById,
  } = useConversations({
    onError: (msg) => showToast(msg, "warning"),
  });

  const {
    messages,
    activeConversationId,
    pipelineStage,
    activityRun,
    isStreaming,
    sendMessage: streamSend,
    regenerateAssistant,
    editUserMessage,
    stopGeneration,
    resetChat,
    loadMessages,
    updateMessageRating,
  } = useChatStream({
    onRunComplete: () => {
      refreshConversations();
    },
    onArtifact: (file) => {
      if (typeof window !== "undefined" && window.innerWidth >= 1024) {
        openPreview(file);
      } else {
        setPreviewItem(file);
      }
    },
  });

  const sendMessage = useCallback(
    async (text, overrideAttachments = null) => {
      const filesToSend = overrideAttachments ?? attachments;
      if ((!text?.trim() && filesToSend.length === 0) || isStreaming) return;
      setPromptText("");
      if (!overrideAttachments) setAttachments([]);
      await streamSend(
        text || "",
        filesToSend,
        modePreference,
        customInstructions,
      );
    },
    [attachments, customInstructions, isStreaming, modePreference, streamSend],
  );

  const regenerateMessage = useCallback(
    async (assistantId) => {
      await regenerateAssistant(
        assistantId,
        modePreference,
        customInstructions,
      );
    },
    [customInstructions, modePreference, regenerateAssistant],
  );

  const editMessage = useCallback(
    async (userMessageId, newContent) => {
      await editUserMessage(
        userMessageId,
        newContent,
        modePreference,
        customInstructions,
      );
    },
    [customInstructions, editUserMessage, modePreference],
  );

  const startNewChat = useCallback(
    (opts) => {
      const syncHistory =
        typeof opts?.syncHistory === "boolean" ? opts.syncHistory : true;
      resetChat();
      setPromptText("");
      setAttachments([]);
      setPreviewItem(null);
      if (syncHistory) syncBrowserUrl(null);
    },
    [resetChat, setPreviewItem],
  );

  const loadConversation = useCallback(
    async (id, opts) => {
      const syncHistory =
        typeof opts?.syncHistory === "boolean" ? opts.syncHistory : true;
      setConversationStatus("loading");
      try {
        const data = await loadById(id);
        let latestRunSummary = null;
        const lastRun = data.runs?.[data.runs.length - 1];
        if (lastRun?.id) {
          try {
            const trace = await getRunTrace(lastRun.id);
            latestRunSummary = {
              runId: trace.run.id,
              mode: trace.run.mode,
              latencyMs: trace.run.total_latency_ms,
              degraded: trace.run.degraded,
              subtasks: (trace.run.subtasks || []).map((s) => ({
                id: s.local_id,
                title: s.prompt.slice(0, 48),
                task_type: s.task_type,
                depends_on: s.depends_on || [],
                status: s.status,
                provider: s.provider,
                model: s.model,
                latencyMs: s.latency_ms,
                error: s.error,
              })),
            };
          } catch {
            latestRunSummary = null;
          }
        }
        loadMessages(id, data.messages, latestRunSummary);
        setConversationStatus("success");
        if (syncHistory) syncBrowserUrl(id);
      } catch (err) {
        setConversationStatus("error");
        showToast(err.message || "Failed to load conversation.", "error");
        if (!syncHistory) syncBrowserUrl(null, { replace: true });
      }
    },
    [loadById, loadMessages, showToast],
  );

  // Sync URL cleanly when a new conversation gets its server-assigned ID
  useEffect(() => {
    if (activeConversationId) {
      syncBrowserUrl(activeConversationId, { replace: true });
    }
  }, [activeConversationId]);

  // Load conversation from URL on initial mount and handle browser Back/Forward seamlessly
  const didInitUrlRef = useRef(false);
  useEffect(() => {
    if (!didInitUrlRef.current) {
      didInitUrlRef.current = true;
      const initialId = getConversationIdFromPath(window.location.pathname);
      if (initialId) {
        loadConversation(initialId, { syncHistory: false });
      }
    }

    const handlePopState = () => {
      const nextId = getConversationIdFromPath(window.location.pathname);
      if (nextId) {
        loadConversation(nextId, { syncHistory: false });
      } else {
        startNewChat({ syncHistory: false });
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [loadConversation, startNewChat]);

  const sendFeedback = useCallback(
    async (runId, rating) => {
      try {
        await submitFeedback({ runId, rating });
        updateMessageRating(runId, rating);
        showToast(
          rating === 1
            ? "Thanks for the feedback!"
            : "Feedback saved — thank you.",
          "success",
        );
      } catch (err) {
        showToast(err.message || "Could not save feedback.", "warning");
        throw err;
      }
    },
    [showToast, updateMessageRating],
  );

  const value = useMemo(
    () => ({
      messages,
      promptText,
      setPromptText,
      attachments,
      setAttachments,
      modePreference,
      setModePreference,
      customInstructions,
      setCustomInstructions,
      isGenerating: isStreaming,
      pipelineStage,
      activityRun,
      activeConversationId,
      conversationStatus,
      conversations,
      totalConversations,
      hasMoreConversations,
      loadingMoreConversations,
      conversationsListStatus,
      refreshConversations,
      loadMoreConversations,
      sendMessage,
      regenerateMessage,
      editMessage,
      stopGeneration,
      startNewChat,
      loadConversation,
      renameConversation: renameById,
      pinConversation: pinById,
      deleteConversation: removeById,
      sendFeedback,
    }),
    [
      messages,
      promptText,
      attachments,
      modePreference,
      customInstructions,
      setCustomInstructions,
      isStreaming,
      pipelineStage,
      activityRun,
      activeConversationId,
      conversationStatus,
      conversations,
      totalConversations,
      hasMoreConversations,
      loadingMoreConversations,
      conversationsListStatus,
      refreshConversations,
      loadMoreConversations,
      sendMessage,
      regenerateMessage,
      editMessage,
      stopGeneration,
      startNewChat,
      loadConversation,
      renameById,
      pinById,
      removeById,
      sendFeedback,
    ],
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error("useChat must be used within a ChatProvider");
  return ctx;
}

export default ChatContext;
