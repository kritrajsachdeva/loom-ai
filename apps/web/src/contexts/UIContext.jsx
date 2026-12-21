import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useLayoutEffect,
} from "react";

const UIContext = createContext(null);

const THEME_STORAGE_KEY = "loom-theme";
const THEME_CLASSES = ["theme-dark", "theme-light"];
const VALID_THEMES = ["dark", "light"];

function getStoredTheme() {
  if (typeof window === "undefined") return "dark";
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  return VALID_THEMES.includes(stored) ? stored : "dark";
}

function applyThemeClass(theme) {
  const root = document.documentElement;
  const active = VALID_THEMES.includes(theme) ? theme : "dark";
  THEME_CLASSES.forEach((cls) => root.classList.remove(cls));
  root.classList.add(`theme-${active}`);
}

export function UIProvider({ children }) {
  const [theme, setThemeState] = useState(getStoredTheme);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [rightPanelTab, setRightPanelTab] = useState("activity"); // 'preview' | 'activity'
  const [previewItem, setPreviewItem] = useState(null);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);

  const setTheme = useCallback((nextTheme) => {
    if (!VALID_THEMES.includes(nextTheme)) return;
    setThemeState(nextTheme);
    localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  }, []);

  useLayoutEffect(() => {
    applyThemeClass(theme);
  }, [theme]);

  const showToast = useCallback((message, type = "info") => {
    setToastMessage({ message, type, id: Date.now() });
    setTimeout(() => setToastMessage(null), 3000);
  }, []);

  const toggleSidebar = useCallback(
    () => setSidebarCollapsed((prev) => !prev),
    [],
  );

  const openPreview = useCallback((item) => {
    setPreviewItem(item);
    setRightPanelTab("preview");
    setRightPanelOpen(true);
  }, []);

  const openActivity = useCallback(() => {
    setRightPanelTab("activity");
    setRightPanelOpen(true);
  }, []);

  const closeRightPanel = useCallback(() => setRightPanelOpen(false), []);

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      rightPanelOpen,
      setRightPanelOpen,
      rightPanelTab,
      setRightPanelTab,
      previewItem,
      setPreviewItem,
      openPreview,
      openActivity,
      closeRightPanel,
      isSettingsModalOpen,
      setIsSettingsModalOpen,
      isCommandPaletteOpen,
      setIsCommandPaletteOpen,
      toastMessage,
      showToast,
    }),
    [
      theme,
      setTheme,
      sidebarCollapsed,
      toggleSidebar,
      rightPanelOpen,
      rightPanelTab,
      previewItem,
      openPreview,
      openActivity,
      closeRightPanel,
      isSettingsModalOpen,
      isCommandPaletteOpen,
      toastMessage,
      showToast,
    ],
  );

  return <UIContext.Provider value={value}>{children}</UIContext.Provider>;
}

export function useUI() {
  const context = useContext(UIContext);
  if (!context) throw new Error("useUI must be used within a UIProvider");
  return context;
}

export default UIContext;
