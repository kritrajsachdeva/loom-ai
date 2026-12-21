import React, { useState, useEffect, useRef } from "react";
import {
  Paperclip,
  Mic,
  MicOff,
  ArrowUp,
  Square,
  X,
  FileText,
  Image as ImageIcon,
  Zap,
  Layers,
  Sparkles,
} from "lucide-react";
import { useUI } from "../../contexts/UIContext";
import { useChat } from "../../contexts/ChatContext";
import { extractFiles } from "../../lib/apiClient";
import Spinner from "../ui/Spinner";

const MAX_INPUT_CHARS = 8000;

const MODE_OPTIONS = [
  {
    id: "auto",
    label: "Auto",
    icon: Sparkles,
    title: "Smart routing: single for simple, parallel for mixed tasks",
  },
  {
    id: "single",
    label: "Fast",
    icon: Zap,
    title: "Force fast single-agent mode",
  },
  {
    id: "multi",
    label: "Thorough",
    icon: Layers,
    title: "Full multi-agent synthesis",
  },
];

export function Composer({
  onSend,
  onStop,
  isGenerating = false,
  autoFocus = false,
}) {
  const { showToast, openPreview } = useUI();
  const {
    promptText,
    setPromptText,
    attachments,
    setAttachments,
    modePreference,
    setModePreference,
  } = useChat();
  const [isListening, setIsListening] = useState(false);
  const [uploading, setUploading] = useState(false);
  const recognitionRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (autoFocus) textareaRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return undefined;

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    recognition.onresult = (event) => {
      let finalTranscript = "";
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal)
          finalTranscript += event.results[i][0].transcript;
      }
      if (finalTranscript) {
        setPromptText((prev) =>
          `${prev}${prev ? " " : ""}${finalTranscript}`.slice(
            0,
            MAX_INPUT_CHARS,
          ),
        );
      }
    };

    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
    recognitionRef.current = recognition;
    return () => recognition.stop?.();
  }, [setPromptText]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [promptText]);

  const handleFilesAdded = async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    if (attachments.length + files.length > 5) {
      showToast("You can attach up to 5 files per message.", "warning");
      return;
    }

    setUploading(true);
    try {
      const parsed = await extractFiles(files);
      setAttachments((prev) => [...prev, ...parsed]);
    } catch (err) {
      showToast(err.message || "Could not process attached file.", "error");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handlePaste = (e) => {
    const pastedFiles = Array.from(e.clipboardData?.files || []);
    if (pastedFiles.length > 0) {
      e.preventDefault();
      handleFilesAdded(pastedFiles);
    }
  };

  const toggleListening = () => {
    if (!recognitionRef.current) {
      showToast("Voice typing is not supported in this browser.", "warning");
      return;
    }
    if (isListening) recognitionRef.current.stop();
    else {
      try {
        recognitionRef.current.start();
        setIsListening(true);
      } catch {
        setIsListening(false);
      }
    }
  };

  const handleSubmit = () => {
    if (
      (!promptText.trim() && attachments.length === 0) ||
      isGenerating ||
      uploading
    )
      return;
    if (isListening && recognitionRef.current) recognitionRef.current.stop();
    onSend?.(promptText);
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const canSend =
    (promptText.trim().length > 0 || attachments.length > 0) && !uploading;

  return (
    <div className="w-full bg-[var(--bg-card)] border border-[var(--border-subtle)] focus-within:border-[var(--border-strong)] rounded-2xl p-3 shadow-sm transition-colors">
      {(attachments.length > 0 || uploading) && (
        <div className="flex flex-wrap items-center gap-2 pb-2.5 mb-2 border-b border-[var(--border-subtle)]">
          {attachments.map((file) => (
            <div
              key={file.id}
              className="flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-xl bg-[var(--bg-card-hover)] border border-[var(--border-subtle)] text-xs max-w-[220px]"
            >
              <button
                type="button"
                onClick={() => openPreview(file)}
                className="flex items-center gap-1.5 min-w-0 cursor-pointer text-[var(--text-primary)] hover:underline"
                title={`Preview ${file.name}`}
              >
                {file.kind === "image" ? (
                  <ImageIcon className="w-3.5 h-3.5 shrink-0 text-[var(--accent-violet)]" />
                ) : (
                  <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--accent-violet)]" />
                )}
                <span className="truncate">{file.name}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setAttachments((prev) => prev.filter((f) => f.id !== file.id))
                }
                className="p-0.5 rounded-lg hover:bg-black/10 theme-dark:hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label={`Remove ${file.name}`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
          {uploading && (
            <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] px-2">
              <Spinner size="sm" />
              <span>Reading file...</span>
            </div>
          )}
        </div>
      )}

      <label htmlFor="loom-prompt-input" className="sr-only">
        Message Loom AI
      </label>
      <textarea
        id="loom-prompt-input"
        ref={textareaRef}
        value={promptText}
        onChange={(e) => setPromptText(e.target.value)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        placeholder="Ask anything or attach files (PDF, DOCX, MD, XML, CSV, code, images)..."
        rows={1}
        maxLength={MAX_INPUT_CHARS}
        className="w-full bg-transparent text-[var(--text-primary)] placeholder-[var(--text-muted)] text-[15px] resize-none focus:outline-none custom-scrollbar px-1.5 py-1 leading-relaxed"
      />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 mt-1 border-t border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => handleFilesAdded(e.target.files)}
            accept=".pdf,.docx,.md,.markdown,.txt,.csv,.tsv,.json,.xml,.yaml,.yml,.html,.htm,.svg,.js,.jsx,.ts,.tsx,.py,.java,.c,.cpp,.go,.rs,.sql,.sh,.css,.scss,.log,.png,.jpg,.jpeg,.webp,.gif"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || isGenerating}
            className="loom-btn-surface p-2 rounded-xl cursor-pointer disabled:opacity-40"
            title="Attach files (PDF, DOCX, MD, XML, CSV, code, images)"
            aria-label="Attach files"
          >
            <Paperclip className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={toggleListening}
            className={`p-2 rounded-xl border transition-colors cursor-pointer ${
              isListening
                ? "bg-rose-500/15 text-rose-500 border-rose-500/30"
                : "loom-btn-surface"
            }`}
            title={isListening ? "Stop voice input" : "Voice input"}
            aria-label="Voice input"
          >
            {isListening ? (
              <MicOff className="w-3.5 h-3.5" />
            ) : (
              <Mic className="w-3.5 h-3.5" />
            )}
          </button>

          {/* Loom Mode Selector Pill */}
          <div
            className="flex items-center p-0.5 rounded-xl bg-[var(--bg-base)] border border-[var(--border-subtle)] sm:ml-1"
            role="group"
            aria-label="Routing mode"
          >
            {MODE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const active = modePreference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setModePreference(opt.id)}
                  title={opt.title}
                  aria-pressed={active}
                  className={`flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                    active
                      ? "loom-pill-active"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="w-3 h-3 shrink-0" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {promptText.length > 0 && (
            <span className="text-[11px] text-[var(--text-muted)] font-mono">
              {promptText.length}/{MAX_INPUT_CHARS}
            </span>
          )}

          {isGenerating ? (
            <button
              type="button"
              onClick={onStop}
              className="p-2 rounded-xl bg-rose-500 text-white hover:bg-rose-600 transition-colors cursor-pointer"
              title="Stop generating"
              aria-label="Stop generating"
            >
              <Square className="w-4 h-4 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!canSend}
              className={`p-2 rounded-xl transition-all ${
                canSend
                  ? "loom-btn-primary cursor-pointer shadow-sm"
                  : "bg-[var(--bg-card-hover)] text-[var(--text-muted)] border border-[var(--border-subtle)] cursor-not-allowed"
              }`}
              aria-label="Send Message"
            >
              <ArrowUp className="w-4 h-4 stroke-[2.5px]" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default Composer;
