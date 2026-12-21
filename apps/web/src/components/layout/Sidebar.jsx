/**
 * @file Sidebar.jsx
 * @description Clean Claude/ChatGPT-style sidebar keeping LoomLogo, New Chat, search, grouped history, and privacy note.
 */

import React, { useMemo, useState } from "react";
import {
  Plus,
  MessageSquare,
  Pin,
  Search,
  Settings,
  PanelLeftClose,
  ShieldAlert,
} from "lucide-react";
import LoomLogo from "../ui/LoomLogo";
import SidebarItem from "../ui/SidebarItem";
import { useUI } from "../../contexts/UIContext";
import { useChat } from "../../contexts/ChatContext";

export function Sidebar() {
  const {
    sidebarCollapsed,
    toggleSidebar,
    setIsSettingsModalOpen,
    setIsCommandPaletteOpen,
    showToast,
  } = useUI();
  const {
    conversations,
    totalConversations,
    hasMoreConversations,
    loadingMoreConversations,
    loadMoreConversations,
    conversationsListStatus,
    startNewChat,
    loadConversation,
    renameConversation,
    pinConversation,
    deleteConversation,
    activeConversationId,
  } = useChat();
  const [searchTerm, setSearchTerm] = useState("");

  const handleRename = async (id, newTitle) => {
    try {
      await renameConversation(id, newTitle);
      showToast("Chat renamed", "success");
    } catch (err) {
      showToast(err.message || "Failed to rename chat", "warning");
    }
  };

  const handlePin = async (id, pinned) => {
    try {
      await pinConversation(id, pinned);
      showToast(pinned ? "Chat pinned" : "Chat unpinned", "success");
    } catch (err) {
      showToast(err.message || "Failed to update pin", "warning");
    }
  };

  const handleDelete = async (id) => {
    try {
      await deleteConversation(id);
      showToast("Chat deleted", "success");
      if (id === activeConversationId) startNewChat();
    } catch (err) {
      showToast(err.message || "Failed to delete chat", "warning");
    }
  };

  const groupedConversations = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    );
    const startOfYesterday = new Date(startOfToday);
    startOfYesterday.setDate(startOfYesterday.getDate() - 1);
    const startOfWeek = new Date(startOfToday);
    startOfWeek.setDate(startOfWeek.getDate() - 7);

    const filtered = conversations.filter((c) =>
      `${c.title || ""} ${c.last_message || ""}`
        .toLowerCase()
        .includes(searchTerm.trim().toLowerCase()),
    );

    const groups = {};
    for (const c of filtered) {
      if (c.pinned) {
        groups.Pinned = [...(groups.Pinned || []), c];
        continue;
      }
      const updatedAt = new Date(c.updated_at);
      const label =
        updatedAt >= startOfToday
          ? "Today"
          : updatedAt >= startOfYesterday
            ? "Yesterday"
            : updatedAt >= startOfWeek
              ? "Last Week"
              : "Earlier";
      groups[label] = [...(groups[label] || []), c];
    }
    return groups;
  }, [conversations, searchTerm]);

  return (
    <aside
      className={`
        h-full flex-shrink-0 overflow-hidden
        sidebar-shell flex flex-col justify-between border-r border-[var(--border-subtle)]
        transition-all duration-200 ease-in-out
        ${sidebarCollapsed ? "w-0 opacity-0 pointer-events-none border-r-0" : "w-64 opacity-100"}
      `}
      aria-label="Conversation history"
    >
      <div className="w-64 h-full flex flex-col justify-between shrink-0 overflow-hidden">
        <div className="flex flex-col min-h-0 flex-1">
          <div className="h-12 px-3 flex items-center justify-between border-b border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={startNewChat}
              className="cursor-pointer hover:opacity-80 transition-opacity focus:outline-none flex items-center pl-1.5"
              title="New chat"
              aria-label="New chat"
            >
              <LoomLogo size="md" className="pl-0" />
            </button>
            <button
              type="button"
              onClick={toggleSidebar}
              className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] rounded-lg transition-colors cursor-pointer"
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>

          <div className="px-3 pt-3 pb-1">
            <button
              type="button"
              onClick={startNewChat}
              className="loom-btn-surface w-full flex items-center gap-2 py-2 px-3 rounded-xl font-medium text-xs cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0 text-[var(--accent-violet)]" />
              <span>New chat</span>
            </button>
          </div>

          <div className="px-3 py-2 space-y-3 overflow-y-auto flex-1 custom-scrollbar">
            <label className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-base)] text-[var(--text-muted)] focus-within:border-[var(--border-strong)] transition-colors">
              <Search className="w-3.5 h-3.5 shrink-0" />
              <input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search chats"
                aria-label="Search chats"
                className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none min-w-0"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setIsCommandPaletteOpen(true);
                }}
                className="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                title="Open Command Palette (Ctrl+K)"
              >
                ⌘K
              </button>
            </label>

            {conversationsListStatus === "loading" &&
              conversations.length === 0 && (
                <div className="px-2 text-xs text-[var(--text-muted)]">
                  Loading chats...
                </div>
              )}

            {conversationsListStatus === "error" &&
              conversations.length === 0 && (
                <div className="px-2 text-xs text-[var(--text-muted)]">
                  Could not load chat history.
                </div>
              )}

            {Object.entries(groupedConversations).map(([group, items]) => (
              <div className="space-y-0.5" key={group}>
                <div className="px-2.5 text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1 mt-2">
                  {group}
                </div>
                {items.map((c) => (
                  <SidebarItem
                    key={c.id}
                    icon={c.pinned ? Pin : MessageSquare}
                    label={c.title || "New Chat"}
                    isActive={c.id === activeConversationId}
                    pinned={Boolean(c.pinned)}
                    onClick={() => loadConversation(c.id)}
                    onRename={(newName) => handleRename(c.id, newName)}
                    onPin={(pinned) => handlePin(c.id, pinned)}
                    onDelete={() => handleDelete(c.id)}
                  />
                ))}
              </div>
            ))}

            {hasMoreConversations && (
              <button
                type="button"
                disabled={loadingMoreConversations}
                onClick={loadMoreConversations}
                className="loom-btn-surface w-full py-1.5 px-3 rounded-xl text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50 mt-2"
              >
                {loadingMoreConversations
                  ? "Loading older chats..."
                  : `Show older chats (${Math.max(0, totalConversations - conversations.length)} left)`}
              </button>
            )}
          </div>
        </div>

        <div className="p-3 border-t border-[var(--border-subtle)] space-y-2">
          <div className="px-2.5 py-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-start gap-2 text-[10px] text-[var(--text-muted)] leading-snug">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--text-secondary)]" />
            <span>
              Prompts and files go to third-party AI providers. Avoid sensitive
              data.
            </span>
          </div>
          <SidebarItem
            icon={Settings}
            label="Settings & Limits"
            onClick={() => setIsSettingsModalOpen(true)}
          />
        </div>
      </div>
    </aside>
  );
}

export default Sidebar;
