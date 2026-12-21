import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import {
  RefreshCw,
  XCircle,
  Copy,
  Check,
  ThumbsUp,
  ThumbsDown,
  ChevronDown,
  ChevronUp,
  Layers,
  FileText,
  Image as ImageIcon,
  Pencil,
  PanelRightOpen,
  Download,
  Sparkles,
  CheckCircle2,
  Clock,
} from "lucide-react";
import CodeBlock from "./CodeBlock";
import LoomLogo from "../ui/LoomLogo";
import TraceView from "../activity/TraceView";
import { useUI } from "../../contexts/UIContext";
import { generatePdfFile } from "../../lib/apiClient";

function formatTime(rawTimestamp) {
  if (!rawTimestamp) return "";
  const parsed = new Date(rawTimestamp);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return "";
}

const QUICK_FOLLOWUPS = [
  {
    label: "Shorter",
    prompt: "Make that shorter and keep only the essential points.",
  },
  {
    label: "Simpler",
    prompt:
      "Explain that in simpler beginner-friendly terms with a quick analogy.",
  },
  {
    label: "Quiz me",
    prompt:
      "Give me 3 quick quiz questions based on that to test my understanding.",
  },
];

export function MessageBubble({
  message,
  onRegenerate,
  onEditUser,
  onFeedback,
  isLatestAssistant = false,
  onQuickAction,
}) {
  const isUser = message.role === "user";
  const { openPreview, showToast } = useUI();
  const [copied, setCopied] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [stepsExpanded, setStepsExpanded] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [feedbackStatus, setFeedbackStatus] = useState("idle");
  const [isEditing, setIsEditing] = useState(false);
  const [draftEdit, setDraftEdit] = useState(message.content || "");

  const handleCopy = () => {
    navigator.clipboard.writeText(message.content || "");
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleOpenInPreview = () => {
    const firstHeading = (message.content || "")
      .match(/^#{1,3}\s+(.+)$/m)?.[1]
      ?.trim();
    const safeName = firstHeading
      ? `${
          firstHeading
            .replace(/[^a-z0-9 _-]+/gi, "")
            .slice(0, 40)
            .trim() || "Document"
        }.md`
      : "Loom Document.md";
    openPreview({
      id: `doc-${message.id}`,
      name: safeName,
      kind: "text",
      previewFormat: "markdown",
      textContent: message.content || "",
    });
  };

  const handleDownloadPdf = async (
    customFilename = null,
    textOverride = null,
  ) => {
    const content = textOverride ?? message.content ?? "";
    if (!content.trim() || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const firstHeading =
        content.match(/^#{1,3}\s+(.+)$/m)?.[1]?.trim() || "Loom AI Response";
      const { blob, filename } = await generatePdfFile({
        title: customFilename
          ? customFilename.replace(/\.pdf$/i, "")
          : firstHeading,
        content,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = customFilename || filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err.message || "Could not generate PDF.", "error");
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleRate = async (rating) => {
    if (!message.runId || !onFeedback || feedbackStatus === "loading") return;
    setFeedbackStatus("loading");
    try {
      await onFeedback(message.runId, rating);
      setFeedbackStatus("success");
    } catch {
      setFeedbackStatus("error");
    }
  };

  const handleSaveEdit = () => {
    if (!draftEdit.trim()) return;
    setIsEditing(false);
    onEditUser?.(message.id, draftEdit);
  };

  if (isUser) {
    const attachments = message.attachments || [];
    return (
      <div className="flex justify-end px-4 py-1 select-text group">
        <div className="max-w-[80%] flex flex-col items-end gap-1.5">
          {attachments.length > 0 && (
            <div className="flex flex-wrap justify-end gap-2">
              {attachments.map((att) =>
                att.kind === "image" && att.dataUrl ? (
                  <button
                    key={att.id || att.name}
                    type="button"
                    onClick={() => openPreview(att)}
                    className="rounded-xl overflow-hidden border border-[var(--border-subtle)] hover:opacity-90 transition-opacity cursor-pointer"
                    title={`Preview ${att.name}`}
                  >
                    <img
                      src={att.dataUrl}
                      alt={att.name}
                      className="max-h-36 max-w-48 object-cover"
                    />
                  </button>
                ) : (
                  <button
                    key={att.id || att.name}
                    type="button"
                    onClick={() => openPreview(att)}
                    className="loom-btn-surface flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs cursor-pointer"
                    title={`Open ${att.name} in preview`}
                  >
                    {att.kind === "image" ? (
                      <ImageIcon className="w-3.5 h-3.5 text-[var(--accent-violet)]" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-[var(--accent-violet)]" />
                    )}
                    <span className="truncate max-w-[180px] font-medium">
                      {att.name}
                    </span>
                    {att.pageCount != null && (
                      <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                        ({att.pageCount}p)
                      </span>
                    )}
                  </button>
                ),
              )}
            </div>
          )}

          {isEditing ? (
            <div className="w-full min-w-[280px] sm:min-w-[400px] p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-strong)] space-y-2">
              <textarea
                value={draftEdit}
                onChange={(e) => setDraftEdit(e.target.value)}
                rows={3}
                className="w-full bg-transparent text-sm text-[var(--text-primary)] focus:outline-none resize-y"
                autoFocus
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    setDraftEdit(message.content || "");
                  }}
                  className="loom-btn-surface px-3 py-1 rounded-xl text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  className="loom-btn-primary px-3 py-1 rounded-xl text-xs font-medium cursor-pointer"
                >
                  Save & Send
                </button>
              </div>
            </div>
          ) : (
            <div className="px-4 py-2.5 rounded-2xl rounded-br-sm bg-[var(--bg-card)] border border-[var(--border-subtle)] text-[var(--text-primary)] text-[15px] leading-relaxed whitespace-pre-wrap break-words shadow-sm">
              {message.content}
            </div>
          )}

          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] pr-1 select-none">
            {onEditUser && !isEditing && (
              <button
                type="button"
                onClick={() => {
                  setDraftEdit(message.content || "");
                  setIsEditing(true);
                }}
                className="opacity-0 group-hover:opacity-100 p-1 rounded-lg hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)] transition-all cursor-pointer"
                title="Edit & resend"
                aria-label="Edit prompt"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className="opacity-0 group-hover:opacity-100 p-1 rounded-lg hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)] transition-all cursor-pointer"
              title="Copy prompt"
              aria-label="Copy prompt"
            >
              {copied ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
            </button>
            {message.timestamp && <span>{formatTime(message.timestamp)}</span>}
          </div>
        </div>
      </div>
    );
  }

  const agentCount = message.subtaskCount || 1;
  const secondsLabel =
    message.latencyMs != null
      ? `${(message.latencyMs / 1000).toFixed(1)}s`
      : null;
  const wordCount = (message.content || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const readMinutes = Math.max(1, Math.round(wordCount / 200));

  return (
    <div className="flex flex-col gap-2 px-4 py-2 max-w-full select-text">
      <div className="flex items-center gap-2 select-none">
        <LoomLogo size="sm" className="pl-0" />
        {message.degraded && (
          <span className="text-[10px] px-2 py-0.5 rounded-lg bg-amber-500/10 text-amber-500 border border-amber-500/20 font-medium">
            degraded
          </span>
        )}
      </div>

      {message.isStreaming && (
        <div className="select-none">
          <button
            type="button"
            onClick={() =>
              message.liveSteps?.length > 0 && setStepsExpanded((prev) => !prev)
            }
            className={`inline-flex items-center gap-2 py-1 text-xs font-medium ${
              message.liveSteps?.length > 0
                ? "cursor-pointer hover:opacity-85"
                : "cursor-default"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent-violet)] animate-pulse shrink-0" />
            <span className="loom-shimmer-text">
              {message.liveStatus || "Thinking through your request..."}
            </span>
            {message.liveSteps?.length > 0 &&
              (stepsExpanded ? (
                <ChevronUp className="w-3 h-3 text-[var(--text-muted)]" />
              ) : (
                <ChevronDown className="w-3 h-3 text-[var(--text-muted)]" />
              ))}
          </button>

          {stepsExpanded && message.liveSteps?.length > 0 && (
            <div className="mt-1.5 mb-1 pl-3 border-l border-[var(--border-subtle)] space-y-1">
              {message.liveSteps.map((step) => (
                <div
                  key={step.id}
                  className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]"
                >
                  {step.status === "done" ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                  ) : step.status === "failed" ? (
                    <XCircle className="w-3 h-3 text-rose-500 shrink-0" />
                  ) : (
                    <Clock className="w-3 h-3 text-[var(--accent-violet)] animate-pulse shrink-0" />
                  )}
                  <span
                    className={
                      step.status === "running"
                        ? "loom-shimmer-text font-medium"
                        : ""
                    }
                  >
                    {step.title}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {message.isError ? (
        <div className="flex items-start gap-2 text-sm text-rose-500 bg-rose-500/5 border border-rose-500/20 rounded-xl px-3.5 py-2.5">
          <XCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span className="leading-relaxed">{message.content}</span>
        </div>
      ) : (
        <div className="text-[15px] text-[var(--text-primary)] leading-relaxed space-y-2.5 break-words">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[rehypeKatex]}
            components={{
              h1: ({ children }) => (
                <h1 className="text-xl font-semibold mt-4 mb-2">{children}</h1>
              ),
              h2: ({ children }) => (
                <h2 className="text-lg font-semibold mt-3.5 mb-1.5">
                  {children}
                </h2>
              ),
              h3: ({ children }) => (
                <h3 className="text-base font-semibold mt-3 mb-1">
                  {children}
                </h3>
              ),
              p: ({ children }) => (
                <p className="leading-relaxed">{children}</p>
              ),
              ul: ({ children }) => (
                <ul className="list-disc pl-5 space-y-1">{children}</ul>
              ),
              ol: ({ children }) => (
                <ol className="list-decimal pl-5 space-y-1">{children}</ol>
              ),
              li: ({ children }) => (
                <li className="leading-relaxed">{children}</li>
              ),
              blockquote: ({ children }) => (
                <blockquote className="border-l-2 border-[var(--accent-violet)] pl-3 text-[var(--text-secondary)]">
                  {children}
                </blockquote>
              ),
              a: ({ href, children }) => (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--accent-text)] underline underline-offset-2 hover:opacity-80"
                >
                  {children}
                </a>
              ),
              table: ({ children }) => (
                <div className="overflow-x-auto my-2">
                  <table className="min-w-full border-collapse border border-[var(--border-subtle)] text-xs">
                    {children}
                  </table>
                </div>
              ),
              th: ({ children }) => (
                <th className="border border-[var(--border-subtle)] px-2.5 py-1.5 bg-[var(--bg-card)] text-left font-semibold">
                  {children}
                </th>
              ),
              td: ({ children }) => (
                <td className="border border-[var(--border-subtle)] px-2.5 py-1.5">
                  {children}
                </td>
              ),
              code: ({ className, children, ...props }) => {
                const match = /language-([\w-]+)/.exec(className || "");
                const rawCode = String(children).replace(/\n$/, "");
                const isBlock = Boolean(match) || rawCode.includes("\n");
                if (isBlock) {
                  return (
                    <CodeBlock
                      code={rawCode}
                      language={match ? match[1] : "text"}
                    />
                  );
                }
                return (
                  <code
                    className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-subtle)] font-mono text-[0.85em]"
                    {...props}
                  >
                    {children}
                  </code>
                );
              },
            }}
          >
            {message.content || ""}
          </ReactMarkdown>
          {message.isStreaming && (
            <span className="inline-block w-[2px] h-[1em] bg-[var(--accent-violet)] align-middle ml-0.5 animate-pulse" />
          )}
          {Array.isArray(message.attachments) &&
            message.attachments.length > 0 && (
              <div className="pt-2 space-y-2 select-none">
                {message.attachments.map((att) => (
                  <div
                    key={att.id || att.name}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-strong)] max-w-md"
                  >
                    <button
                      type="button"
                      onClick={() => openPreview(att)}
                      className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer hover:opacity-85"
                    >
                      <div className="w-8 h-8 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-soft-border)] flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4 text-[var(--accent-violet)]" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                          {att.name}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)] uppercase">
                          {att.kind === "pdf" ? "PDF Document" : "Document"}
                          {att.pageCount != null
                            ? ` · ${att.pageCount} ${att.pageCount === 1 ? "page" : "pages"}`
                            : ""}
                          {att.size
                            ? ` · ${(att.size / 1024).toFixed(1)} KB`
                            : ""}
                        </div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openPreview(att)}
                        className="loom-btn-surface px-2.5 py-1 rounded-xl text-[11px] font-medium cursor-pointer"
                      >
                        Preview
                      </button>
                      {att.dataUrl ? (
                        <a
                          href={att.dataUrl}
                          download={att.name || "document.pdf"}
                          className="loom-btn-primary inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-medium cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>PDF</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadPdf(
                              att.name,
                              att.textContent || message.content,
                            )
                          }
                          className="loom-btn-primary inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-medium cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>PDF</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
        </div>
      )}

      {!message.isStreaming && (
        <div className="space-y-1.5 pt-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)] select-none">
            {message.timestamp && <span>{formatTime(message.timestamp)}</span>}

            {!message.isError && wordCount >= 40 && (
              <>
                <span>·</span>
                <span>
                  {wordCount} words (~{readMinutes}m read)
                </span>
              </>
            )}

            {!message.isError && message.runId && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => setTraceOpen((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border transition-colors cursor-pointer font-medium ${
                    traceOpen
                      ? "loom-pill-active"
                      : "loom-btn-surface text-[var(--text-secondary)]"
                  }`}
                  aria-expanded={traceOpen}
                >
                  <Layers className="w-3 h-3" />
                  <span>
                    Built from {agentCount}{" "}
                    {agentCount === 1 ? "agent" : "agents"}
                    {secondsLabel ? ` in ${secondsLabel}` : ""}
                  </span>
                  {traceOpen ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              </>
            )}

            <div className="flex items-center gap-1 ml-auto sm:ml-1">
              {!message.isError && (
                <>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="p-1.5 rounded-lg hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-all cursor-pointer"
                    title={copied ? "Copied!" : "Copy response"}
                    aria-label="Copy response"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenInPreview}
                    className="p-1.5 rounded-lg hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-all cursor-pointer"
                    title="Open response in Preview panel"
                    aria-label="Open response in Preview panel"
                  >
                    <PanelRightOpen className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadPdf()}
                    disabled={downloadingPdf}
                    className="p-1.5 rounded-lg hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-all cursor-pointer disabled:opacity-50"
                    title="Download as PDF"
                    aria-label="Download as PDF"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </>
              )}

              {onRegenerate && (
                <button
                  type="button"
                  onClick={() => onRegenerate(message.id)}
                  className="p-1.5 rounded-lg hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-all cursor-pointer"
                  title="Regenerate response"
                  aria-label="Regenerate response"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              )}

              {!message.isError && message.runId && onFeedback && (
                <>
                  <button
                    type="button"
                    disabled={feedbackStatus === "loading"}
                    onClick={() => handleRate(1)}
                    className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                      message.rating === 1
                        ? "text-emerald-500 bg-emerald-500/10"
                        : "hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)]"
                    }`}
                    title="Helpful response"
                    aria-label="Thumbs up"
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={feedbackStatus === "loading"}
                    onClick={() => handleRate(-1)}
                    className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                      message.rating === -1
                        ? "text-rose-500 bg-rose-500/10"
                        : "hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)]"
                    }`}
                    title="Needs improvement"
                    aria-label="Thumbs down"
                  >
                    <ThumbsDown className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {isLatestAssistant &&
            !message.isError &&
            onQuickAction &&
            wordCount >= 15 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 select-none">
                {QUICK_FOLLOWUPS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => onQuickAction(item.prompt)}
                    className="loom-btn-surface px-2.5 py-1 rounded-full text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

          {traceOpen && message.runId && <TraceView runId={message.runId} />}
        </div>
      )}
    </div>
  );
}

export default MessageBubble;
