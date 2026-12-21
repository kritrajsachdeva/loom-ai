/**
 * @file CodeBlock.jsx
 * @description Syntax-highlighted code block with Copy and "Open in Preview" panel action.
 */

import React, { useState } from "react";
import { Copy, Check, PanelRightOpen } from "lucide-react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import {
  oneDark,
  oneLight,
} from "react-syntax-highlighter/dist/esm/styles/prism";
import { useUI } from "../../contexts/UIContext";

function mapPreviewFormat(language = "") {
  const lang = language.toLowerCase();
  if (lang === "html" || lang === "htm" || lang === "svg") return "html";
  if (lang === "md" || lang === "markdown") return "markdown";
  if (lang === "xml") return "xml";
  if (lang === "json") return "json";
  if (lang === "csv" || lang === "tsv") return "csv";
  return "code";
}

export function CodeBlock({ code, language = "text", title }) {
  const [copied, setCopied] = useState(false);
  const { theme, openPreview } = useUI();

  const isLight =
    theme === "light" ||
    (theme === "system" &&
      typeof window !== "undefined" &&
      !window.matchMedia("(prefers-color-scheme: dark)").matches);

  const baseTheme = isLight ? oneLight : oneDark;
  const cleanTheme = {
    ...baseTheme,
    'pre[class*="language-"]': {
      ...(baseTheme['pre[class*="language-"]'] || {}),
      background: "transparent",
    },
    'code[class*="language-"]': {
      ...(baseTheme['code[class*="language-"]'] || {}),
      background: "transparent",
    },
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleOpenPanel = () => {
    const ext = language && language !== "text" ? language : "txt";
    openPreview({
      id: `code-${Date.now()}`,
      name: title || `snippet.${ext}`,
      kind: "text",
      previewFormat: mapPreviewFormat(language),
      language,
      textContent: code,
    });
  };

  return (
    <div className="my-3 rounded-xl overflow-hidden bg-[var(--bg-sidebar)] border border-[var(--border-subtle)] text-xs font-mono">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
        <span className="font-sans font-medium text-[11px]">
          {title || language}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleOpenPanel}
            className="flex items-center gap-1 px-2 py-1 text-[11px] font-sans hover:text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] rounded transition-colors cursor-pointer"
            title="Open in right panel"
          >
            <PanelRightOpen className="w-3.5 h-3.5" />
            <span>Open</span>
          </button>
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-1 text-[11px] font-sans hover:text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] rounded transition-colors cursor-pointer"
            title="Copy code"
            aria-label="Copy code"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500" />
                <span className="text-emerald-500 font-medium">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto custom-scrollbar">
        <SyntaxHighlighter
          language={language}
          style={cleanTheme}
          codeTagProps={{ style: { background: "transparent" } }}
          customStyle={{
            margin: 0,
            padding: "0.85rem 1rem",
            background: "transparent",
            fontSize: "0.79rem",
            lineHeight: "1.55",
          }}
        >
          {code}
        </SyntaxHighlighter>
      </div>
    </div>
  );
}

export default CodeBlock;
