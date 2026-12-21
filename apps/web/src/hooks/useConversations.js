import { useState, useCallback, useEffect, useRef } from "react";
import {
  listConversations,
  getConversation,
  renameConversation,
  pinConversation,
  deleteConversation,
} from "../lib/apiClient";

const PAGE_SIZE = 20;

export function useConversations({ onError } = {}) {
  const [conversations, setConversations] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [status, setStatus] = useState("idle"); // idle | loading | success | error
  const loadedCountRef = useRef(PAGE_SIZE);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const refresh = useCallback(async () => {
    setStatus("loading");
    try {
      const limit = Math.max(PAGE_SIZE, loadedCountRef.current);
      const data = await listConversations({ limit, offset: 0 });
      const items = data.conversations || [];
      setConversations(items);
      setTotal(data.total ?? items.length);
      setHasMore(Boolean(data.hasMore));
      setStatus("success");
    } catch (err) {
      setStatus("error");
      onErrorRef.current?.(err.message);
    }
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const data = await listConversations({
        limit: PAGE_SIZE,
        offset: conversations.length,
      });
      const next = data.conversations || [];
      setConversations((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const merged = [...prev, ...next.filter((c) => !seen.has(c.id))];
        loadedCountRef.current = Math.max(PAGE_SIZE, merged.length);
        return merged;
      });
      setTotal(data.total ?? conversations.length + next.length);
      setHasMore(Boolean(data.hasMore));
    } catch (err) {
      onErrorRef.current?.(err.message);
    } finally {
      setLoadingMore(false);
    }
  }, [conversations.length, hasMore, loadingMore]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const loadById = useCallback(async (id) => {
    return getConversation(id);
  }, []);

  const renameById = useCallback(
    async (id, title) => {
      await renameConversation(id, title);
      await refresh();
    },
    [refresh],
  );

  const pinById = useCallback(
    async (id, pinned) => {
      await pinConversation(id, pinned);
      await refresh();
    },
    [refresh],
  );

  const removeById = useCallback(
    async (id) => {
      await deleteConversation(id);
      await refresh();
    },
    [refresh],
  );

  return {
    conversations,
    total,
    hasMore,
    loadingMore,
    status,
    refresh,
    loadMore,
    loadById,
    renameById,
    pinById,
    removeById,
  };
}
