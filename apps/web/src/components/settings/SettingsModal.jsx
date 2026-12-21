/**
 * @file SettingsModal.jsx
 * @description Clean Settings modal with Dark/Light appearance selector and simplified Overall + per-provider % usage bars.
 */

import React, { useCallback, useEffect, useState } from "react";
import { Activity, RefreshCw, Clock, Moon, Sun, Sparkles } from "lucide-react";
import Modal from "../ui/Modal";
import { useUI } from "../../contexts/UIContext";
import { useChat } from "../../contexts/ChatContext";
import { getHealth } from "../../lib/apiClient";

const THEME_OPTIONS = [
  {
    id: "dark",
    label: "Dark",
    icon: Moon,
    previewClass: "bg-[#0c0d12]",
    cardClass: "bg-[#181b26] border-white/10",
    accentClass: "bg-gradient-to-r from-[#c084fc] via-[#8b5cf6] to-[#3b82f6]",
  },
  {
    id: "light",
    label: "Light",
    icon: Sun,
    previewClass: "bg-[#dbdee3]",
    cardClass: "bg-white border-slate-900/10",
    accentClass: "bg-gradient-to-r from-[#a855f7] via-[#7c3aed] to-[#2563eb]",
  },
];

function formatCountdown(isoTimestamp, nowMs) {
  if (!isoTimestamp) return "Unknown";
  const diff = new Date(isoTimestamp).getTime() - nowMs;
  if (Number.isNaN(diff) || diff <= 0) return "Refreshing soon";
  const totalSec = Math.floor(diff / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function ThemePreviewCard({ option, isSelected, onSelect }) {
  const Icon = option.icon;
  return (
    <button
      type="button"
      onClick={() => onSelect(option.id)}
      className={`group flex flex-col gap-2.5 p-2.5 rounded-2xl transition-all text-left cursor-pointer border ${
        isSelected
          ? "border-[var(--accent-violet)] bg-[var(--accent-soft)]"
          : "border-[var(--border-subtle)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]"
      }`}
      aria-pressed={isSelected}
      aria-label={`${option.label} theme`}
    >
      <div
        className={`relative w-full aspect-[16/10] rounded-xl overflow-hidden border border-[var(--border-subtle)] p-2.5 flex flex-col justify-between ${option.previewClass}`}
      >
        <div className="flex items-center justify-between">
          <div className={`h-1.5 w-10 rounded-full ${option.accentClass}`} />
          <Icon className="w-3.5 h-3.5 text-slate-400" />
        </div>
        <div className={`h-6 w-full rounded-lg border ${option.cardClass}`} />
      </div>
      <span
        className={`text-xs font-semibold text-center w-full ${
          isSelected
            ? "text-[var(--accent-text)]"
            : "text-[var(--text-secondary)]"
        }`}
      >
        {option.label}
      </span>
    </button>
  );
}

export function SettingsModal() {
  const {
    isSettingsModalOpen,
    setIsSettingsModalOpen,
    theme,
    setTheme,
    showToast,
  } = useUI();
  const { customInstructions, setCustomInstructions } = useChat();
  const [draftInstructions, setDraftInstructions] =
    useState(customInstructions);
  const [health, setHealth] = useState(null);
  const [healthStatus, setHealthStatus] = useState("idle");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (isSettingsModalOpen) {
      setDraftInstructions(customInstructions);
    }
  }, [isSettingsModalOpen, customInstructions]);

  const loadHealth = useCallback(() => {
    setHealthStatus("loading");
    getHealth()
      .then((data) => {
        setHealth(data);
        setHealthStatus("success");
      })
      .catch(() => setHealthStatus("error"));
  }, []);

  useEffect(() => {
    if (!isSettingsModalOpen) return undefined;
    loadHealth();
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isSettingsModalOpen, loadHealth]);

  return (
    <Modal
      isOpen={isSettingsModalOpen}
      onClose={() => setIsSettingsModalOpen(false)}
      title="Settings & Usage Limits"
      maxWidth="max-w-2xl"
    >
      <div className="space-y-6">
        <div>
          <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-1">
            Appearance
          </h3>
          <p className="text-xs text-[var(--text-secondary)] mb-3">
            Switch between Loom Dark and Loom Light.
          </p>
          <div className="grid grid-cols-2 gap-3 max-w-sm">
            {THEME_OPTIONS.map((option) => (
              <ThemePreviewCard
                key={option.id}
                option={option}
                isSelected={theme === option.id}
                onSelect={setTheme}
              />
            ))}
          </div>
        </div>

        <div className="pt-5 border-t border-[var(--border-subtle)] space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[var(--accent-violet)]" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Custom Instructions
              </h3>
            </div>
            <span className="text-[11px] font-mono text-[var(--text-muted)]">
              {draftInstructions.length} / 1500
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Tell Loom how you prefer answers formatted (e.g., exam-ready bullet
            style, concise code-first replies, or beginner analogies).
          </p>
          <textarea
            value={draftInstructions}
            onChange={(e) =>
              setDraftInstructions(e.target.value.slice(0, 1500))
            }
            rows={3}
            placeholder="e.g. Always keep explanations concise, start with a quick TL;DR, and explain jargon in plain English."
            className="w-full rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] focus:border-[var(--accent-violet)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none resize-y"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCustomInstructions(draftInstructions);
                showToast("Custom instructions saved", "success");
              }}
              className="loom-btn-primary px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
            >
              Save instructions
            </button>
            {draftInstructions && (
              <button
                type="button"
                onClick={() => {
                  setDraftInstructions("");
                  setCustomInstructions("");
                  showToast("Custom instructions cleared", "info");
                }}
                className="loom-btn-surface px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="pt-5 border-t border-[var(--border-subtle)] space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[var(--accent-violet)]" />
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Usage Limits
              </h3>
            </div>
            <button
              type="button"
              onClick={loadHealth}
              className="loom-btn-surface flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer"
            >
              <RefreshCw
                className={`w-3 h-3 ${healthStatus === "loading" ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>

          {healthStatus === "error" && (
            <p className="text-xs text-rose-500">
              Unable to reach backend health endpoint.
            </p>
          )}

          {health && (
            <>
              {/* Overall Limit Card */}
              <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-strong)] space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Overall Pool Limit
                  </span>
                  <span className="font-mono font-semibold text-[var(--accent-text)]">
                    {health.overallRemainingPct ?? 100}% left
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-[var(--bg-card-hover)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${health.overallRemainingPct ?? 100}%`,
                      background:
                        "linear-gradient(90deg, var(--accent-pink), var(--accent-violet), var(--accent-blue))",
                    }}
                  />
                </div>
                {health.earliestRefreshAt && (
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <Clock className="w-3 h-3" />
                    <span>
                      Next refresh in{" "}
                      {formatCountdown(health.earliestRefreshAt, nowMs)}
                    </span>
                  </div>
                )}
              </div>

              {/* Per-Provider Clean Percentage Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {Object.entries(health.providers || {}).map(([name, info]) => {
                  const pct = info.remainingPct;

                  return (
                    <div
                      key={name}
                      className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold capitalize text-[var(--text-primary)]">
                          {name}
                        </span>
                        {info.status !== "ready" && (
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-lg font-semibold ${
                              info.status === "cooling_down" ||
                              info.status === "out_of_quota"
                                ? "bg-amber-500/10 text-amber-500 border border-amber-500/20"
                                : "bg-[var(--bg-card-hover)] text-[var(--text-muted)]"
                            }`}
                          >
                            {info.status === "cooling_down" &&
                            info.cooldownRemainingMs > 0
                              ? `${Math.ceil(info.cooldownRemainingMs / 1000)}s`
                              : info.status.replace(/_/g, " ")}
                          </span>
                        )}
                      </div>

                      {info.configured ? (
                        <>
                          {pct != null ? (
                            <div className="w-full h-1.5 rounded-full bg-[var(--bg-card-hover)] overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all"
                                style={{
                                  width: `${pct}%`,
                                  background:
                                    "linear-gradient(90deg, var(--accent-pink), var(--accent-violet), var(--accent-blue))",
                                }}
                              />
                            </div>
                          ) : (
                            <div className="w-full h-1.5 rounded-full bg-[var(--bg-card-hover)]" />
                          )}
                          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] gap-2">
                            <span className="font-mono font-medium text-[var(--text-primary)] truncate">
                              {pct != null
                                ? info.neuronsLimit
                                  ? `${pct}% left (${info.neuronsToday || 0} / ${info.neuronsLimit.toLocaleString()} neurons)`
                                  : info.rpd != null &&
                                      info.remainingRequests != null
                                    ? `${pct}% left (${info.remainingRequests}/${info.rpd} req)`
                                    : `${pct}% left`
                                : `${info.requestsToday || 0} req · ${(info.tokensToday || 0).toLocaleString()} tok today`}
                            </span>
                            <span className="inline-flex items-center gap-1 shrink-0">
                              <Clock className="w-3 h-3" />
                              {formatCountdown(info.resetAt, nowMs)}
                            </span>
                          </div>
                          {info.models && Object.keys(info.models).length > 1 && (
                            <div className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                              {Object.entries(info.models)
                                .map(
                                  ([m, b]) =>
                                    `${m.split("/").pop()}: ${b.remaining}/${b.limit}`,
                                )
                                .join(" · ")}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Not configured
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

export default SettingsModal;
