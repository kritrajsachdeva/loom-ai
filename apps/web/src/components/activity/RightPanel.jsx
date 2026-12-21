import React, { useEffect } from "react";
import { useUI } from "../../contexts/UIContext";
import FilePreview from "./FilePreview";

export function RightPanel() {
  const { rightPanelOpen, previewItem, closeRightPanel } = useUI();

  useEffect(() => {
    if (!rightPanelOpen) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") closeRightPanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rightPanelOpen, closeRightPanel]);

  if (!rightPanelOpen || !previewItem) return null;

  return (
    <aside
      className="fixed inset-y-0 right-0 z-40 w-full sm:w-[500px] lg:static lg:w-[500px] xl:w-[560px] shrink-0 h-full border-l border-[var(--border-subtle)] sidebar-shell flex flex-col animate-fade-in"
      aria-label="Artifact and document preview"
    >
      <FilePreview item={previewItem} onClose={closeRightPanel} />
    </aside>
  );
}

export default RightPanel;
