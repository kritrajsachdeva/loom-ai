/**
 * @file App.jsx
 * @description Main application shell wrapping UIProvider, ChatProvider, ChatWorkspace, SettingsModal, and Toast.
 */

import React from "react";
import { UIProvider, useUI } from "./contexts/UIContext";
import { ChatProvider } from "./contexts/ChatContext";
import ChatWorkspace from "./components/workspace/ChatWorkspace";
import SettingsModal from "./components/settings/SettingsModal";
import CommandPalette from "./components/ui/CommandPalette";
import Toast from "./components/ui/Toast";

function AppContent() {
  const { toastMessage } = useUI();

  return (
    <div className="min-h-screen app-shell text-[var(--text-primary)] font-sans antialiased overflow-hidden relative">
      <ChatWorkspace />
      <SettingsModal />
      <CommandPalette />
      {toastMessage && (
        <Toast message={toastMessage.message} type={toastMessage.type} />
      )}
    </div>
  );
}

export function App() {
  return (
    <UIProvider>
      <ChatProvider>
        <AppContent />
      </ChatProvider>
    </UIProvider>
  );
}

export default App;
