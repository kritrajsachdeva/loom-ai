import React, { useState } from "react";
import { FileText, PanelLeft, Plus, Upload, Download } from "lucide-react";
import MessageList from "./MessageList";
import Composer from "./Composer";
import LoomLogo from "../ui/LoomLogo";
import { useChat } from "../../contexts/ChatContext";
import { useUI } from "../../contexts/UIContext";
import { extractFiles } from "../../lib/apiClient";

const SUGGESTION_CHIPS = [
  {
    label: "Code + Complexity + Tweet",
    prompt:
      "Write a Python function that removes duplicates from a list while keeping order, explain its time complexity, and write a two-line tweet announcing it.",
  },
  {
    label: "Loan Math + Email",
    prompt:
      "Calculate the monthly payment on a $15,000 loan at 6.5% APR over 3 years, and draft a polite email asking a bank about early payoff fees.",
  },
  {
    label: "Explain TCP vs UDP",
    prompt:
      "What is the difference between TCP and UDP? Compare reliability, speed, and common uses.",
  },
  {
    label: "Summarize Action Items",
    prompt:
      "Summarize these points into 3 clear action items: Launch beta Friday, fix login timeout bug before Thursday QA, and send changelog draft to marketing.",
  },
];

export function ChatPanel() {
  const {
    messages,
    conversations,
    activeConversationId,
    sendMessage,
    regenerateMessage,
    editMessage,
    stopGeneration,
    startNewChat,
    isGenerating,
    pipelineStage,
    setPromptText,
    setAttachments,
    attachments,
    sendFeedback,
  } = useChat();
  const {
    sidebarCollapsed,
    toggleSidebar,
    rightPanelOpen,
    previewItem,
    openPreview,
    closeRightPanel,
    showToast,
  } = useUI();

  const [isDragging, setIsDragging] = useState(false);

  const isLandingState = messages.length === 0;
  const activeTitle =
    conversations.find((c) => c.id === activeConversationId)?.title ||
    (isLandingState ? "New chat" : "Conversation");

  const handleDrop = async (e) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length === 0) return;
    if (attachments.length + files.length > 5) {
      showToast("You can attach up to 5 files per message.", "warning");
      return;
    }
    try {
      const parsed = await extractFiles(files);
      setAttachments((prev) => [...prev, ...parsed]);
    } catch (err) {
      showToast(err.message || "Could not attach file.", "error");
    }
  };

  const handleExportMarkdown = () => {
    if (messages.length === 0) return;
    const md = messages
      .map(
        (m) => `### ${m.role === "user" ? "You" : "Loom AI"}\n\n${m.content}`,
      )
      .join("\n\n---\n\n");
    const url = URL.createObjectURL(
      new Blob([md], { type: "text/markdown;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "loom-chat"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="h-full flex flex-col chat-panel-shell relative overflow-hidden"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="absolute inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none">
          <div className="px-6 py-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-strong)] flex items-center gap-3 text-sm font-medium text-[var(--text-primary)] shadow-xl">
            <Upload className="w-5 h-5 text-[var(--accent-violet)]" />
            <span>
              Drop files to attach (PDF, DOCX, MD, XML, CSV, code, images)
            </span>
          </div>
        </div>
      )}

      {/* Persistent Unified Top Bar */}
      <header className="h-12 px-3 sm:px-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {sidebarCollapsed && (
            <>
              <button
                type="button"
                onClick={toggleSidebar}
                className="loom-btn-surface p-1.5 rounded-xl cursor-pointer"
                title="Open sidebar"
                aria-label="Open sidebar"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={startNewChat}
                className="loom-btn-surface p-1.5 rounded-xl cursor-pointer"
                title="New chat"
                aria-label="New chat"
              >
                <Plus className="w-4 h-4" />
              </button>
            </>
          )}
          <span className="text-xs font-semibold text-[var(--text-secondary)] truncate pl-1">
            {activeTitle}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isLandingState && (
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="loom-btn-surface flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium cursor-pointer"
              title="Export chat as Markdown"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Export</span>
            </button>
          )}

          {previewItem && (
            <button
              type="button"
              onClick={() =>
                rightPanelOpen ? closeRightPanel() : openPreview(previewItem)
              }
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                rightPanelOpen ? "loom-pill-active" : "loom-btn-surface"
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Preview</span>
            </button>
          )}
        </div>
      </header>

      {/* Single Continuous Workspace Body */}
      <div className="flex-1 min-h-0 flex flex-col">
        {isLandingState ? (
          <div className="flex-1 flex flex-col items-center justify-end pb-6 px-4 text-center">
            <LoomLogo size="hero" />
            <p className="text-sm text-[var(--text-secondary)] mt-3">
              Multi-model specialist routing — ask anything or attach any file.
            </p>
          </div>
        ) : (
          <MessageList
            messages={messages}
            isGenerating={isGenerating}
            pipelineStage={pipelineStage}
            onRegenerate={regenerateMessage}
            onEditUser={editMessage}
            onFeedback={sendFeedback}
            onQuickAction={(followUp) => sendMessage(followUp, [])}
          />
        )}

        <div className="w-full max-w-3xl mx-auto px-4 pb-3 pt-1 shrink-0">
          <Composer
            onSend={sendMessage}
            onStop={stopGeneration}
            isGenerating={isGenerating}
            autoFocus={isLandingState}
          />
        </div>

        {isLandingState && (
          <div className="flex-1 flex flex-col items-center justify-start pt-3 px-4">
            <div className="flex flex-wrap items-center justify-center gap-2 max-w-2xl">
              {SUGGESTION_CHIPS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => setPromptText(chip.prompt)}
                  className="loom-btn-surface px-3.5 py-1.5 rounded-full text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default ChatPanel;
