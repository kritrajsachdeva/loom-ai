import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Plus,
  MessageSquare,
  Pin,
  Settings,
  Moon,
  Sun,
  CornerDownLeft,
} from "lucide-react";
import { useUI } from "../../contexts/UIContext";
import { useChat } from "../../contexts/ChatContext";

export function CommandPalette() {
  const {
    isCommandPaletteOpen,
    setIsCommandPaletteOpen,
    theme,
    setTheme,
    setIsSettingsModalOpen,
  } = useUI();
  const { conversations, startNewChat, loadConversation } = useChat();

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    const handleGlobalKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      } else if (e.key === "Escape" && isCommandPaletteOpen) {
        e.preventDefault();
        setIsCommandPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, [isCommandPaletteOpen, setIsCommandPaletteOpen]);

  useEffect(() => {
    if (isCommandPaletteOpen) {
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isCommandPaletteOpen]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();

    const quickActions = [
      {
        id: "action-new-chat",
        group: "Actions",
        label: "Start new chat",
        icon: Plus,
        run: () => startNewChat(),
      },
      {
        id: "action-theme",
        group: "Actions",
        label: `Switch to ${theme === "dark" ? "Light" : "Dark"} mode`,
        icon: theme === "dark" ? Sun : Moon,
        run: () => setTheme(theme === "dark" ? "light" : "dark"),
      },
      {
        id: "action-settings",
        group: "Actions",
        label: "Open Settings, Custom Instructions & Usage Limits",
        icon: Settings,
        run: () => setIsSettingsModalOpen(true),
      },
    ].filter((item) => !q || item.label.toLowerCase().includes(q));

    const matchingChats = conversations
      .filter(
        (c) =>
          !q ||
          `${c.title || ""} ${c.last_message || ""}`.toLowerCase().includes(q),
      )
      .slice(0, 8)
      .map((c) => ({
        id: `chat-${c.id}`,
        group: c.pinned ? "Pinned Chats" : "Chats",
        label: c.title || "New Chat",
        hint: c.last_message ? c.last_message.slice(0, 55) : "",
        icon: c.pinned ? Pin : MessageSquare,
        run: () => loadConversation(c.id),
      }));

    return [...quickActions, ...matchingChats];
  }, [
    query,
    theme,
    conversations,
    startNewChat,
    setTheme,
    setIsSettingsModalOpen,
    loadConversation,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!isCommandPaletteOpen) return null;

  const executeItem = (item) => {
    if (!item) return;
    setIsCommandPaletteOpen(false);
    item.run();
  };

  const handleKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) =>
        items.length ? (prev + 1) % items.length : 0,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) =>
        items.length ? (prev - 1 + items.length) % items.length : 0,
      );
    } else if (e.key === "Enter" && items[selectedIndex]) {
      e.preventDefault();
      executeItem(items[selectedIndex]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4 bg-black/70 backdrop-blur-md animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setIsCommandPaletteOpen(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className="w-full max-w-lg rounded-2xl modal-shell border border-[var(--border-subtle)] shadow-2xl overflow-hidden animate-fade-in">
        <div className="flex items-center gap-2.5 px-4 py-3 modal-header-shell border-b border-[var(--border-subtle)]">
          <Search className="w-4 h-4 text-[var(--accent-violet)] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search chats or jump to an action..."
            aria-label="Command palette search"
            className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto custom-scrollbar p-2 space-y-1">
          {items.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
              No matching commands or conversations.
            </div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => executeItem(item)}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer ${
                    isSelected
                      ? "loom-pill-active"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)] border border-transparent"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-3.5 h-3.5 shrink-0 text-[var(--accent-violet)]" />
                    <div className="min-w-0">
                      <div className="font-medium truncate">{item.label}</div>
                      {item.hint && (
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {item.hint}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-[10px] text-[var(--text-muted)]">
                    <span>{item.group}</span>
                    {isSelected && (
                      <CornerDownLeft className="w-3 h-3 text-[var(--accent-violet)]" />
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

export default CommandPalette;
