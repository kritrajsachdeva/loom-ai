import React, { useEffect, useState } from "react";
import { getRunTrace } from "../../lib/apiClient";
import SubtaskCard from "./SubtaskCard";
import Spinner from "../ui/Spinner";

export function TraceView({ runId }) {
  const [status, setStatus] = useState("idle"); // idle | loading | success | error
  const [trace, setTrace] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!runId) return;
    let cancelled = false;
    setStatus("loading");
    getRunTrace(runId)
      .then((data) => {
        if (cancelled) return;
        setTrace(data.run);
        setStatus("success");
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.message);
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [runId]);

  if (status === "loading") {
    return (
      <div className="flex items-center gap-2 py-2 text-xs text-[var(--text-muted)]">
        <Spinner size="sm" />
        <span>Loading trace...</span>
      </div>
    );
  }

  if (status === "error") {
    return (
      <p className="text-xs text-rose-400 py-2">
        {error || "Could not load trace."}
      </p>
    );
  }

  if (!trace) return null;

  const planTitles = new Map(
    (trace.plan?.subtasks || []).map((s) => [s.id, s.title]),
  );

  return (
    <div className="mt-2 p-3 rounded-2xl bg-black/[0.03] theme-dark:bg-white/[0.03] border border-[var(--border-subtle)] space-y-2.5 animate-fade-in">
      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
        <span>
          Mode:{" "}
          <strong className="text-[var(--text-primary)]">{trace.mode}</strong> ·
          Planner:{" "}
          <strong className="text-[var(--text-primary)]">
            {trace.planner_source}
          </strong>
        </span>
        {trace.total_latency_ms != null && (
          <span className="font-mono">
            {(trace.total_latency_ms / 1000).toFixed(2)}s total
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2">
        {(trace.subtasks || []).map((sub) => (
          <SubtaskCard
            key={sub.id}
            showPrompt
            subtask={{
              id: sub.local_id,
              title: planTitles.get(sub.local_id) || sub.local_id,
              task_type: sub.task_type,
              prompt: sub.prompt,
              depends_on: sub.depends_on || [],
              status: sub.status,
              provider: sub.provider,
              model: sub.model,
              latencyMs: sub.latency_ms,
              error: sub.error,
            }}
          />
        ))}
      </div>
    </div>
  );
}

export default TraceView;
