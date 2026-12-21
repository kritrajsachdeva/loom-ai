/**
 * @file ChatWorkspace.jsx
 * @description 3-pane Claude/ChatGPT-style workspace: Sidebar, continuous ChatPanel, and RightPanel (Preview + Activity).
 */

import React from "react";
import Sidebar from "../layout/Sidebar";
import ChatPanel from "../chat/ChatPanel";
import RightPanel from "../activity/RightPanel";

export function ChatWorkspace() {
  return (
    <div className="h-screen w-screen flex overflow-hidden app-shell font-sans relative">
      <Sidebar />
      <main className="flex-1 h-full min-w-0">
        <ChatPanel />
      </main>
      <RightPanel />
    </div>
  );
}

export default ChatWorkspace;
