import React from "react";
import {
  Code2,
  Calculator,
  PenTool,
  BookOpen,
  FileText,
  MessageCircle,
  CheckCircle2,
  Loader2,
  Clock,
  AlertTriangle,
} from "lucide-react";

const TASK_META = {
  code: {
    label: "Code",
    icon: Code2,
    color: "text-indigo-400 bg-indigo-500/10 border-indigo-500/20",
  },
  reasoning_math: {
    label: "Reasoning",
    icon: Calculator,
    color: "text-violet-400 bg-violet-500/10 border-violet-500/20",
  },
  writing: {
    label: "Writing",
    icon: PenTool,
    color: "text-sky-400 bg-sky-500/10 border-sky-500/20",
  },
  factual_qa: {
    label: "Factual Q&A",
    icon: BookOpen,
    color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
  },
  summarize_rewrite: {
    label: "Summarize",
    icon: FileText,
    color: "text-amber-400 bg-amber-500/10 border-amber-500/20",
  },
  general: {
    label: "General",
    icon: MessageCircle,
    color: "text-slate-400 bg-slate-500/10 border-slate-500/20",
  },
};

const STATUS_STYLE = {
  queued: { label: "Queued", icon: Clock, cls: "text-[var(--text-muted)]" },
  running: {
    label: "Running",
    icon: Loader2,
    cls: "text-indigo-400 animate-spin",
  },
  done: { label: "Done", icon: CheckCircle2, cls: "text-emerald-400" },
  failed: { label: "Failed", icon: AlertTriangle, cls: "text-rose-400" },
  timed_out: { label: "Timed out", icon: AlertTriangle, cls: "text-amber-400" },
  stopped: { label: "Stopped", icon: Clock, cls: "text-[var(--text-muted)]" },
};

export function SubtaskCard({ subtask, showPrompt = false }) {
  const meta = TASK_META[subtask.task_type] || TASK_META.general;
  const TaskIcon = meta.icon;
  const statusInfo = STATUS_STYLE[subtask.status] || STATUS_STYLE.queued;
  const StatusIcon = statusInfo.icon;

  return (
    <div className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] space-y-2 transition-all">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`p-1.5 rounded-lg border shrink-0 ${meta.color}`}>
            <TaskIcon className="w-3.5 h-3.5" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
              {subtask.title || subtask.id}
            </div>
            <div className="text-[10px] text-[var(--text-muted)] flex items-center gap-1.5">
              <span>{meta.label}</span>
              {subtask.depends_on?.length > 0 && (
                <span>• after {subtask.depends_on.join(", ")}</span>
              )}
            </div>
          </div>
        </div>

        <span
          className="inline-flex items-center gap-1 text-[10px] font-medium shrink-0 text-[var(--text-secondary)]"
          title={statusInfo.label}
        >
          <StatusIcon className={`w-3.5 h-3.5 ${statusInfo.cls}`} />
          <span>{statusInfo.label}</span>
        </span>
      </div>

      {(subtask.provider || subtask.latencyMs != null) && (
        <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] pt-1.5 border-t border-[var(--border-subtle)]">
          <span className="truncate font-mono" title={subtask.model || ""}>
            {subtask.provider ? `${subtask.provider}` : "—"}
            {subtask.model ? ` · ${subtask.model}` : ""}
          </span>
          {subtask.latencyMs != null && (
            <span className="shrink-0 ml-2 font-mono">
              {(subtask.latencyMs / 1000).toFixed(2)}s
            </span>
          )}
        </div>
      )}

      {showPrompt && subtask.prompt && (
        <p className="text-[11px] text-[var(--text-secondary)] bg-black/5 theme-dark:bg-black/20 rounded-xl p-2 leading-relaxed">
          {subtask.prompt}
        </p>
      )}

      {subtask.error && (
        <p className="text-[11px] text-rose-400 leading-snug">
          {subtask.error}
        </p>
      )}
    </div>
  );
}

export default SubtaskCard;
