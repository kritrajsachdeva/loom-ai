import React, { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import {
  oneDark,
  oneLight,
} from "react-syntax-highlighter/dist/esm/styles/prism";
import {
  Copy,
  Check,
  Download,
  FileText,
  X,
  Sparkles,
  ExternalLink,
  Code2,
  Pencil,
  Eye,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useUI } from "../../contexts/UIContext";
import { generatePdfFile } from "../../lib/apiClient";
import CodeBlock from "../chat/CodeBlock";

const PDF_THEME_OPTIONS = [
  { id: "violet", label: "Violet", dot: "#8b5cf6" },
  { id: "midnight", label: "Midnight", dot: "#1e293b" },
  { id: "emerald", label: "Emerald", dot: "#059669" },
  { id: "slate", label: "Slate", dot: "#52525b" },
];

function parseCsvRows(raw = "", delimiter = ",") {
  const lines = raw
    .split(/\r?\n/)
    .filter((l) => l.length > 0)
    .slice(0, 200);
  return lines.map((line) => {
    const cells = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    cells.push(cur);
    return cells;
  });
}

function dataUrlToBlob(dataUrl) {
  if (!dataUrl || !dataUrl.startsWith("data:")) return null;
  const [header, b64] = dataUrl.split(",");
  const mimeMatch = header.match(/data:([^;]+);/);
  const mime = mimeMatch ? mimeMatch[1] : "application/octet-stream";
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function deriveTitleFromItem(item) {
  if (!item) return "Loom AI Document";
  const heading = String(item.textContent || "")
    .match(/^#{1,3}\s+(.+)$/m)?.[1]
    ?.trim();
  if (heading) return heading;
  return String(item.name || "Loom AI Document").replace(/\.[^.]+$/, "");
}

function getDefaultViewMode(item) {
  if (!item) return "preview";
  if (item.previewFormat === "pdf") {
    return item.textContent ? "document" : "preview";
  }
  if (
    ["markdown", "html", "csv", "image"].includes(item.previewFormat) ||
    item.previewHtml ||
    item.kind === "image"
  ) {
    return "preview";
  }
  return "source";
}

export function FilePreview({ item, onClose }) {
  const { theme, showToast } = useUI();
  const [viewMode, setViewMode] = useState(() => getDefaultViewMode(item));
  const [copied, setCopied] = useState(false);

  // Live PDF / Document editor state
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [pdfTheme, setPdfTheme] = useState("violet");
  const [onePage, setOnePage] = useState(() => Boolean(item?.onePage));
  const [isRebuilding, setIsRebuilding] = useState(false);
  const [rebuiltPdfBlob, setRebuiltPdfBlob] = useState(null);
  const [rebuiltFilename, setRebuiltFilename] = useState(null);
  const [rebuiltPageCount, setRebuiltPageCount] = useState(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfBlobUrl, setPdfBlobUrl] = useState(null);

  const isLight = theme === "light";
  const isPdf = item?.previewFormat === "pdf";
  const isMarkdown = item?.previewFormat === "markdown";
  const canEdit = Boolean(
    item && item.kind !== "image" && typeof item.textContent === "string",
  );

  useEffect(() => {
    setViewMode(getDefaultViewMode(item));
    setDraftTitle(deriveTitleFromItem(item));
    setDraftContent(item?.textContent || "");
    setRebuiltPdfBlob(null);
    setRebuiltFilename(null);
    setRebuiltPageCount(null);
    setPdfPage(1);
    setPdfTheme("violet");
    setOnePage(Boolean(item?.onePage));
  }, [item?.id, item?.name, item?.textContent, item?.onePage]);

  // Create and clean up blob URL inside the SAME effect (StrictMode-safe!)
  useEffect(() => {
    if (!isPdf) {
      setPdfBlobUrl(null);
      return undefined;
    }

    const blob =
      rebuiltPdfBlob || (item?.dataUrl ? dataUrlToBlob(item.dataUrl) : null);
    if (!blob) {
      setPdfBlobUrl(null);
      return undefined;
    }

    const objectUrl = URL.createObjectURL(blob);
    setPdfBlobUrl(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [isPdf, item?.dataUrl, rebuiltPdfBlob]);

  const csvRows = useMemo(() => {
    if (item?.previewFormat !== "csv" || !item?.textContent) return [];
    const delimiter =
      item.language === "tsv" || item.name?.endsWith(".tsv") ? "\t" : ",";
    return parseCsvRows(item.textContent, delimiter);
  }, [item?.previewFormat, item?.textContent, item?.language, item?.name]);

  if (!item) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-6 text-center text-xs text-[var(--text-muted)]">
        <FileText className="w-8 h-8 mb-2 opacity-40" />
        <p className="font-medium text-[var(--text-secondary)]">
          No file or artifact selected
        </p>
        <p className="mt-1">
          Click any uploaded file or generated document to inspect it here.
        </p>
      </div>
    );
  }

  const activeContent = canEdit ? draftContent : item.textContent || "";
  const activeSize = rebuiltPdfBlob ? rebuiltPdfBlob.size : item.size;
  const activePageCount = rebuiltPageCount || item.pageCount || null;
  const activeFilename = rebuiltFilename || item.name || "artifact.txt";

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
    if (!activeContent) return;
    navigator.clipboard.writeText(activeContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRebuildPdf = async ({
    nextTheme = pdfTheme,
    nextOnePage = onePage,
    switchToPdf = true,
  } = {}) => {
    if (!activeContent.trim() || isRebuilding) return;
    setIsRebuilding(true);
    try {
      const { blob, filename, pageCount } = await generatePdfFile({
        title: draftTitle.trim() || deriveTitleFromItem(item),
        content: activeContent,
        onePage: nextOnePage,
        theme: nextTheme,
      });
      setRebuiltPdfBlob(blob);
      setRebuiltFilename(filename);
      setRebuiltPageCount(pageCount || (nextOnePage ? 1 : null));
      setPdfPage(1);
      if (switchToPdf) setViewMode("preview");
      showToast("PDF updated", "success");
    } catch (err) {
      showToast(err.message || "Could not rebuild PDF.", "error");
    } finally {
      setIsRebuilding(false);
    }
  };

  const handleDownload = async () => {
    if (isPdf || isMarkdown) {
      if (rebuiltPdfBlob) {
        const url = URL.createObjectURL(rebuiltPdfBlob);
        const a = document.createElement("a");
        a.href = url;
        a.download = activeFilename;
        a.click();
        URL.revokeObjectURL(url);
        return;
      }
      if (isPdf && item.dataUrl) {
        const a = document.createElement("a");
        a.href = item.dataUrl;
        a.download = activeFilename;
        a.click();
        return;
      }
    }

    let href = item.dataUrl;
    let tempUrl = null;
    if (!href && activeContent != null) {
      tempUrl = URL.createObjectURL(
        new Blob([activeContent], { type: "text/plain;charset=utf-8" }),
      );
      href = tempUrl;
    }
    if (!href) return;
    const a = document.createElement("a");
    a.href = href;
    a.download = activeFilename;
    a.click();
    if (tempUrl) URL.revokeObjectURL(tempUrl);
  };

  const formatXmlOrJson = () => {
    if (item.previewFormat === "json" && activeContent) {
      try {
        return JSON.stringify(JSON.parse(activeContent), null, 2);
      } catch {
        return activeContent;
      }
    }
    return activeContent;
  };

  const tabs = isPdf
    ? [
        ...(activeContent
          ? [{ id: "document", label: "Document", icon: FileText }]
          : []),
        ...(pdfBlobUrl ? [{ id: "preview", label: "PDF", icon: Eye }] : []),
        ...(canEdit ? [{ id: "edit", label: "Edit", icon: Pencil }] : []),
      ]
    : isMarkdown
      ? [
          { id: "preview", label: "Document", icon: Eye },
          { id: "edit", label: "Edit", icon: Pencil },
          { id: "source", label: "Source", icon: Code2 },
        ]
      : item.kind === "image"
        ? []
        : [
            ...(item.previewFormat === "html" ||
            item.previewFormat === "csv" ||
            item.previewHtml
              ? [{ id: "preview", label: "Preview", icon: Eye }]
              : []),
            ...(canEdit ? [{ id: "source", label: "Code", icon: Code2 }] : []),
            ...(canEdit ? [{ id: "edit", label: "Edit", icon: Pencil }] : []),
          ];

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Row 1: Readable Artifact Title + Primary Actions */}
      <div className="px-4 pt-3 pb-2.5 border-b border-[var(--border-subtle)] space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-soft-border)] flex items-center justify-center shrink-0">
              <FileText className="w-3.5 h-3.5 text-[var(--accent-violet)]" />
            </div>
            <div className="min-w-0">
              <div
                className="text-xs font-semibold text-[var(--text-primary)] truncate"
                title={activeFilename}
              >
                {activeFilename}
              </div>
              <div className="text-[10px] text-[var(--text-muted)] uppercase tracking-wide">
                {item.previewFormat || item.kind || "file"}
                {activeSize ? ` · ${(activeSize / 1024).toFixed(1)} KB` : ""}
                {activePageCount
                  ? ` · ${activePageCount} ${activePageCount === 1 ? "page" : "pages"}`
                  : ""}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {isPdf && pdfBlobUrl && (
              <a
                href={pdfBlobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] cursor-pointer"
                title="Open PDF in new tab"
                aria-label="Open PDF in new tab"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}

            <button
              type="button"
              onClick={handleDownload}
              className="loom-btn-primary flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-medium cursor-pointer"
              title="Download file"
            >
              <Download className="w-3 h-3" />
              <span>Download</span>
            </button>

            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] cursor-pointer"
                title="Close preview"
                aria-label="Close preview"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Row 2: Claude-style Segmented View Switcher + Copy */}
        {(tabs.length > 0 || activeContent) && (
          <div className="flex items-center justify-between gap-2">
            {tabs.length > 0 ? (
              <div className="flex items-center rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-0.5 text-[11px]">
                {tabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = viewMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setViewMode(tab.id)}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
                        active
                          ? "loom-pill-active"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div />
            )}

            {activeContent && (
              <button
                type="button"
                onClick={handleCopy}
                className="loom-btn-surface flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-medium cursor-pointer"
                title="Copy full text"
              >
                {copied ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-500" />
                    <span className="text-emerald-500">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Compact Style Strip above PDF Preview */}
      {isPdf && viewMode === "preview" && canEdit && (
        <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-card)]/60 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[var(--text-muted)] mr-0.5">Style:</span>
            {PDF_THEME_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={isRebuilding}
                onClick={() => {
                  setPdfTheme(opt.id);
                  handleRebuildPdf({
                    nextTheme: opt.id,
                    nextOnePage: onePage,
                    switchToPdf: true,
                  });
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border cursor-pointer transition-colors ${
                  pdfTheme === opt.id
                    ? "loom-pill-active"
                    : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: opt.dot }}
                />
                <span>{opt.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={isRebuilding}
            onClick={() => {
              const next = !onePage;
              setOnePage(next);
              handleRebuildPdf({
                nextTheme: pdfTheme,
                nextOnePage: next,
                switchToPdf: true,
              });
            }}
            className={`px-2 py-0.5 rounded-lg border cursor-pointer font-medium ${
              onePage
                ? "loom-pill-active"
                : "border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
            title="Toggle compact 1-page PDF spacing"
          >
            {isRebuilding
              ? "Updating..."
              : onePage
                ? "1-Page Fit"
                : "Multi-Page"}
          </button>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-auto custom-scrollbar">
        {item.kind === "image" && item.dataUrl && (
          <div className="p-4 flex items-center justify-center min-h-full">
            <img
              src={item.dataUrl}
              alt={item.name}
              className="max-w-full max-h-[80vh] rounded-xl border border-[var(--border-subtle)] object-contain"
            />
          </div>
        )}

        {/* Clean full-width PDF view with page controls and browser sidebars hidden */}
        {isPdf && viewMode === "preview" && pdfBlobUrl && (
          <div className="h-full w-full p-3 bg-[var(--bg-base)] flex flex-col gap-2 min-h-0 overflow-auto custom-scrollbar">
            {activePageCount && activePageCount > 1 && (
              <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] text-[11px] shrink-0">
                <button
                  type="button"
                  disabled={pdfPage <= 1}
                  onClick={() => setPdfPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg loom-btn-surface disabled:opacity-40 cursor-pointer disabled:cursor-default"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <span className="font-mono font-medium text-[var(--text-primary)]">
                  Page {pdfPage} of {activePageCount}
                </span>
                <button
                  type="button"
                  disabled={pdfPage >= activePageCount}
                  onClick={() =>
                    setPdfPage((p) => Math.min(activePageCount, p + 1))
                  }
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg loom-btn-surface disabled:opacity-40 cursor-pointer disabled:cursor-default"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div
              className={`rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-white shadow-md ${
                onePage && (!activePageCount || activePageCount === 1)
                  ? "w-full aspect-[210/297] shrink-0"
                  : "flex-1 min-h-0"
              }`}
            >
              <iframe
                key={`${pdfBlobUrl}-p${pdfPage}`}
                src={`${pdfBlobUrl}#page=${pdfPage}&toolbar=0&navpanes=0&scrollbar=${
                  onePage && (!activePageCount || activePageCount === 1)
                    ? "0"
                    : "1"
                }&view=FitH`}
                style={{ colorScheme: isLight ? "light" : "dark" }}
                title={activeFilename}
                className="w-full h-full border-0 bg-white"
              />
            </div>
          </div>
        )}

        {item.previewFormat === "html" && viewMode === "preview" && (
          <iframe
            srcDoc={activeContent}
            sandbox="allow-scripts"
            title={activeFilename}
            className="w-full h-full border-0 bg-white"
          />
        )}

        {item.previewHtml && viewMode === "preview" && (
          <iframe
            srcDoc={`<!doctype html><html><head><style>body{font-family:system-ui,sans-serif;padding:24px;line-height:1.65;color:#18181b;background:#fff;max-width:740px;margin:0 auto;}table{border-collapse:collapse;width:100%;}td,th{border:1px solid #d4d4d8;padding:6px 10px;}</style></head><body>${item.previewHtml}</body></html>`}
            sandbox=""
            title={activeFilename}
            className="w-full h-full border-0 bg-white"
          />
        )}

        {((isMarkdown && viewMode === "preview") ||
          (isPdf && viewMode === "document")) && (
          <div className="p-4 sm:p-5">
            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-5 sm:p-6 text-sm leading-relaxed space-y-3 text-[var(--text-primary)] shadow-sm">
              <ReactMarkdown
                remarkPlugins={[remarkGfm, remarkMath]}
                rehypePlugins={[rehypeKatex]}
                components={{
                  h1: ({ children }) => (
                    <h1 className="text-lg font-bold pb-2 border-b border-[var(--border-subtle)] text-[var(--text-primary)]">
                      {children}
                    </h1>
                  ),
                  h2: ({ children }) => (
                    <h2 className="text-base font-semibold mt-4 mb-1.5 text-[var(--accent-text)]">
                      {children}
                    </h2>
                  ),
                  h3: ({ children }) => (
                    <h3 className="text-sm font-semibold mt-3 mb-1">
                      {children}
                    </h3>
                  ),
                  ul: ({ children }) => (
                    <ul className="list-disc pl-5 space-y-1">{children}</ul>
                  ),
                  ol: ({ children }) => (
                    <ol className="list-decimal pl-5 space-y-1">{children}</ol>
                  ),
                  blockquote: ({ children }) => (
                    <blockquote className="border-l-2 border-[var(--accent-violet)] pl-3 text-[var(--text-secondary)]">
                      {children}
                    </blockquote>
                  ),
                  table: ({ children }) => (
                    <div className="overflow-x-auto my-2">
                      <table className="min-w-full border-collapse border border-[var(--border-subtle)] text-xs">
                        {children}
                      </table>
                    </div>
                  ),
                  th: ({ children }) => (
                    <th className="border border-[var(--border-subtle)] px-2.5 py-1.5 text-left font-semibold bg-[var(--bg-card-hover)]">
                      {children}
                    </th>
                  ),
                  td: ({ children }) => (
                    <td className="border border-[var(--border-subtle)] px-2.5 py-1.5">
                      {children}
                    </td>
                  ),
                  code: ({ className, children }) => {
                    const match = /language-([\w-]+)/.exec(className || "");
                    const rawCode = String(children).replace(/\n$/, "");
                    if (Boolean(match) || rawCode.includes("\n")) {
                      return (
                        <CodeBlock
                          code={rawCode}
                          language={match ? match[1] : "text"}
                        />
                      );
                    }
                    return (
                      <code className="px-1.5 py-0.5 rounded bg-[var(--bg-card-hover)] font-mono text-xs">
                        {children}
                      </code>
                    );
                  },
                }}
              >
                {activeContent}
              </ReactMarkdown>
            </div>
          </div>
        )}

        {item.previewFormat === "csv" &&
          viewMode === "preview" &&
          csvRows.length > 0 && (
            <div className="p-4 overflow-x-auto">
              <table className="min-w-full border-collapse border border-[var(--border-subtle)] text-xs rounded-xl overflow-hidden">
                <thead>
                  <tr>
                    {csvRows[0].map((cell, idx) => (
                      <th
                        key={idx}
                        className="border border-[var(--border-subtle)] px-2.5 py-1.5 text-left font-semibold bg-[var(--bg-card)]"
                      >
                        {cell}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {csvRows.slice(1).map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className="border border-[var(--border-subtle)] px-2.5 py-1.5"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

        {viewMode === "edit" && canEdit && (
          <div className="h-full flex flex-col p-4 gap-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-[var(--text-muted)]">
                Document Title
              </label>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] focus:border-[var(--accent-violet)] text-xs text-[var(--text-primary)] outline-none"
                placeholder="Document title"
              />
            </div>

            <div className="flex-1 min-h-0 flex flex-col space-y-1.5">
              <label className="text-[11px] font-medium text-[var(--text-muted)]">
                Content (Markdown / Text)
              </label>
              <textarea
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                className="flex-1 min-h-[240px] w-full p-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] focus:border-[var(--accent-violet)] font-mono text-xs text-[var(--text-primary)] leading-relaxed outline-none resize-none custom-scrollbar"
                spellCheck={false}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent-violet)]" />
                <span>Changes reflect live in Document</span>
              </div>

              {(isPdf || isMarkdown) && (
                <button
                  type="button"
                  disabled={isRebuilding}
                  onClick={() =>
                    handleRebuildPdf({
                      nextTheme: pdfTheme,
                      nextOnePage: onePage,
                      switchToPdf: true,
                    })
                  }
                  className="loom-btn-primary flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isRebuilding ? "animate-spin" : ""}`}
                  />
                  <span>
                    {isRebuilding ? "Rebuilding PDF..." : "Apply & Rebuild PDF"}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {(viewMode === "source" ||
          (viewMode === "preview" &&
            !["image", "markdown", "html", "csv"].includes(
              item.previewFormat,
            ) &&
            !item.previewHtml &&
            !(isPdf && pdfBlobUrl))) &&
          item.kind !== "image" && (
            <div className="p-3">
              <SyntaxHighlighter
                language={item.language || "text"}
                style={cleanTheme}
                codeTagProps={{ style: { background: "transparent" } }}
                customStyle={{
                  margin: 0,
                  padding: "0.5rem",
                  background: "transparent",
                  fontSize: "0.78rem",
                  lineHeight: "1.55",
                }}
              >
                {formatXmlOrJson()}
              </SyntaxHighlighter>
            </div>
          )}
      </div>
    </div>
  );
}

export default FilePreview;
