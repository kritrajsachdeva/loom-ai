import React, { useEffect, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";
import MessageBubble from "./MessageBubble";

export function MessageList({
  messages,
  isGenerating,
  onRegenerate,
  onEditUser,
  onFeedback,
  onQuickAction,
}) {
  const scrollContainerRef = useRef(null);
  const bottomRef = useRef(null);
  const [userScrolledUp, setUserScrolledUp] = useState(false);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setUserScrolledUp(distanceFromBottom > 80);
  };

  useEffect(() => {
    if (!userScrolledUp) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isGenerating, userScrolledUp]);

  const scrollToBottom = () => {
    setUserScrolledUp(false);
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  let lastAssistantIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "assistant") {
      lastAssistantIdx = i;
      break;
    }
  }

  return (
    <div className="relative flex-1 min-h-0 flex flex-col w-full">
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto custom-scrollbar w-full"
      >
        <div className="max-w-3xl mx-auto pt-6 pb-14 flex flex-col gap-5 w-full">
          {messages.map((msg, idx) => (
            <MessageBubble
              key={msg.id}
              message={msg}
              isLatestAssistant={idx === lastAssistantIdx && !isGenerating}
              onRegenerate={
                msg.role === "assistant" && !isGenerating ? onRegenerate : null
              }
              onEditUser={
                msg.role === "user" && !isGenerating ? onEditUser : null
              }
              onFeedback={onFeedback}
              onQuickAction={!isGenerating ? onQuickAction : null}
            />
          ))}

          <div ref={bottomRef} />
        </div>
      </div>

      {userScrolledUp && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="loom-btn-surface absolute bottom-3 right-5 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium shadow-lg z-10 cursor-pointer"
          title="Scroll to latest message"
          aria-label="Scroll to latest message"
        >
          <ArrowDown className="w-3.5 h-3.5 text-[var(--accent-violet)]" />
          <span>Jump to bottom</span>
        </button>
      )}
    </div>
  );
}

export default MessageList;
