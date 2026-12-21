const PDFDocument = require("pdfkit");

const PDF_THEMES = {
  violet: {
    name: "Loom Violet",
    bannerBg: "#f5f3ff",
    bannerBorder: "#ddd6fe",
    bannerTitle: "#1e1b4b",
    bannerSub: "#5b21b6",
    accent: "#7c3aed",
    sectionBg: "#f5f3ff",
    sectionText: "#4c1d95",
    codeText: "#4338ca",
    quoteBg: "#faf5ff",
    tableHeaderBg: "#ede9fe",
    tableHeaderText: "#3b0764",
  },
  midnight: {
    name: "Midnight Executive",
    bannerBg: "#0f172a",
    bannerBorder: "#1e293b",
    bannerTitle: "#f8fafc",
    bannerSub: "#a78bfa",
    accent: "#6366f1",
    sectionBg: "#f1f5f9",
    sectionText: "#0f172a",
    codeText: "#3730a3",
    quoteBg: "#f8fafc",
    tableHeaderBg: "#1e293b",
    tableHeaderText: "#f8fafc",
  },
  emerald: {
    name: "Emerald Crisp",
    bannerBg: "#ecfdf5",
    bannerBorder: "#a7f3d0",
    bannerTitle: "#064e3b",
    bannerSub: "#047857",
    accent: "#059669",
    sectionBg: "#ecfdf5",
    sectionText: "#065f46",
    codeText: "#0f766e",
    quoteBg: "#f0fdf4",
    tableHeaderBg: "#d1fae5",
    tableHeaderText: "#064e3b",
  },
  slate: {
    name: "Editorial Slate",
    bannerBg: "#f4f4f5",
    bannerBorder: "#d4d4d8",
    bannerTitle: "#18181b",
    bannerSub: "#52525b",
    accent: "#3f3f46",
    sectionBg: "#f4f4f5",
    sectionText: "#18181b",
    codeText: "#27272a",
    quoteBg: "#fafafa",
    tableHeaderBg: "#e4e4e7",
    tableHeaderText: "#18181b",
  },
};

function toWinAnsiSafe(text = "") {
  return String(text || "")
    .replace(/\\rightarrow|\\to|→/g, "->")
    .replace(/\\leftarrow|←/g, "<-")
    .replace(/\\Rightarrow|⇒/g, "=>")
    .replace(/\\supset|⊃/g, ">")
    .replace(/\\subset|⊂/g, "<")
    .replace(/\\geq|≥/g, ">=")
    .replace(/\\leq|≤/g, "<=")
    .replace(/\\neq|≠/g, "!=")
    .replace(/\\approx|≈/g, "~=")
    .replace(/\\times|×/g, "x")
    .replace(/[—–]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, "...")
    .replace(/\$([^$]+)\$/g, (_, math) => math.trim());
}

function cleanMarkdownLinks(text = "") {
  return String(text || "")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");
}

function parseInlineRuns(rawText = "") {
  const safe = toWinAnsiSafe(cleanMarkdownLinks(rawText));
  const tokens = [];
  const regex = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIdx = 0;
  let match;

  const pushBoldContent = (inner) => {
    const codeSplit = inner.split(/(`[^`]+`)/g);
    for (const part of codeSplit) {
      if (!part) continue;
      if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
        tokens.push({ text: part.slice(1, -1), style: "code" });
      } else {
        tokens.push({ text: part, style: "bold" });
      }
    }
  };

  while ((match = regex.exec(safe)) !== null) {
    if (match.index > lastIdx) {
      tokens.push({ text: safe.slice(lastIdx, match.index), style: "normal" });
    }
    const seg = match[0];
    if (seg.startsWith("**") || seg.startsWith("__")) {
      pushBoldContent(seg.slice(2, -2));
    } else if (seg.startsWith("`")) {
      tokens.push({ text: seg.slice(1, -1), style: "code" });
    } else {
      tokens.push({ text: seg.slice(1, -1), style: "italic" });
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < safe.length) {
    tokens.push({ text: safe.slice(lastIdx), style: "normal" });
  }

  return tokens.filter((t) => t.text.length > 0);
}

function renderInlineRuns(
  doc,
  runs,
  {
    fontSize,
    lineGap,
    indent = 0,
    width,
    baseColor = "#1f2937",
    codeColor = "#4338ca",
  },
) {
  if (!runs || runs.length === 0) return;

  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i];
    const isLast = i === runs.length - 1;
    const isFirst = i === 0;

    if (run.style === "bold") {
      doc.font("Helvetica-Bold").fontSize(fontSize).fillColor("#111827");
    } else if (run.style === "italic") {
      doc.font("Helvetica-Oblique").fontSize(fontSize).fillColor("#374151");
    } else if (run.style === "code") {
      doc
        .font("Courier-Bold")
        .fontSize(Math.max(8, fontSize - 0.7))
        .fillColor(codeColor);
    } else {
      doc.font("Helvetica").fontSize(fontSize).fillColor(baseColor);
    }

    const opts = {
      lineGap,
      continued: !isLast,
      ...(width ? { width } : {}),
      ...(isFirst && indent ? { indent } : {}),
    };
    doc.text(run.text, opts);
  }
}

function ensureSpace(doc, neededHeight, margin) {
  const maxY = doc.page.height - margin - 26;
  if (doc.y > margin + 12 && doc.y + neededHeight > maxY) {
    doc.addPage();
    doc.x = margin;
    doc.y = margin;
    return true;
  }
  return false;
}

function measureRunsHeight(doc, runs, { fontSize, lineGap, width }) {
  const plain = (runs || []).map((r) => r.text).join("") || " ";
  doc.font("Helvetica-Bold").fontSize(fontSize);
  return doc.heightOfString(plain, {
    width: Math.max(20, width),
    lineGap,
  });
}

function renderTable(
  doc,
  rows,
  { margin, contentWidth, fontSize, palette, onePage },
) {
  if (!rows || rows.length === 0) return;
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount <= 0) return;
  const colWidth = contentWidth / colCount;
  const cellPadX = 6;
  const cellPadY = onePage ? 4 : 5.5;

  for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx];
    const isHeader = rIdx === 0;

    let maxRowHeight = 0;
    const cellTexts = [];
    for (let c = 0; c < colCount; c += 1) {
      const cellVal = toWinAnsiSafe(cleanMarkdownLinks(row[c] || "")).replace(
        /\*\*|__|\*|`/g,
        "",
      );
      cellTexts.push(cellVal);
      doc
        .font(isHeader ? "Helvetica-Bold" : "Helvetica")
        .fontSize(fontSize - 0.5);
      const h = doc.heightOfString(cellVal || " ", {
        width: Math.max(20, colWidth - cellPadX * 2),
      });
      if (h > maxRowHeight) maxRowHeight = h;
    }

    const rowHeight = maxRowHeight + cellPadY * 2;
    ensureSpace(doc, rowHeight + 8, margin);
    const startY = doc.y;

    if (isHeader) {
      doc
        .rect(margin, startY, contentWidth, rowHeight)
        .fill(palette.tableHeaderBg);
    } else if (rIdx % 2 === 1) {
      doc.rect(margin, startY, contentWidth, rowHeight).fill("#f8fafc");
    }

    doc.strokeColor("#cbd5e1").lineWidth(0.5);
    doc.rect(margin, startY, contentWidth, rowHeight).stroke();

    for (let c = 0; c < colCount; c += 1) {
      const x = margin + c * colWidth;
      if (c > 0) {
        doc
          .moveTo(x, startY)
          .lineTo(x, startY + rowHeight)
          .stroke();
      }
      doc
        .font(isHeader ? "Helvetica-Bold" : "Helvetica")
        .fontSize(fontSize - 0.5)
        .fillColor(isHeader ? palette.tableHeaderText : "#1f2937")
        .text(cellTexts[c] || "", x + cellPadX, startY + cellPadY, {
          width: Math.max(20, colWidth - cellPadX * 2),
          lineBreak: true,
        });
    }

    doc.x = margin;
    doc.y = startY + rowHeight;
  }

  doc.moveDown(onePage ? 0.3 : 0.5);
}

function renderPdfPass({
  title = "Loom AI Document",
  markdown = "",
  onePage = false,
  theme = "violet",
  margin = 44,
  bodySize = 10.2,
  lineGap = 3.2,
} = {}) {
  return new Promise((resolve, reject) => {
    try {
      const palette = PDF_THEMES[theme] || PDF_THEMES.violet;
      const doc = new PDFDocument({
        size: "A4",
        margin,
        bufferPages: true,
        info: {
          Title: toWinAnsiSafe(title || "Loom AI Document").slice(0, 120),
          Creator: "Loom AI",
        },
      });

      let pageCount = 1;
      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () =>
        resolve({ buffer: Buffer.concat(chunks), pageCount }),
      );
      doc.on("error", reject);

      const contentWidth = doc.page.width - margin * 2;
      const titleFontSize = onePage ? Math.max(11, bodySize + 4.5) : 17;

      // Styled Banner Card at top of Page 1
      const safeTitle = toWinAnsiSafe(
        cleanMarkdownLinks(title || "Loom AI Document"),
      );
      doc.font("Helvetica-Bold").fontSize(titleFontSize);
      const titleHeight = doc.heightOfString(safeTitle, {
        width: contentWidth - 28,
      });
      const bannerHeight = titleHeight + (onePage ? 26 : 44);
      const bannerY = doc.y;

      doc
        .roundedRect(margin, bannerY, contentWidth, bannerHeight, 6)
        .fillAndStroke(palette.bannerBg, palette.bannerBorder);

      // Left vertical accent stripe inside banner
      doc.rect(margin, bannerY, 4.5, bannerHeight).fill(palette.accent);

      doc
        .font("Helvetica-Bold")
        .fontSize(onePage ? 6.8 : 7.5)
        .fillColor(palette.bannerSub)
        .text(
          onePage ? "LOOM AI  |  ONE-PAGE BRIEF" : "LOOM AI  |  DOCUMENT BRIEF",
          margin + 14,
          bannerY + (onePage ? 6 : 9),
        );

      doc
        .font("Helvetica-Bold")
        .fontSize(titleFontSize)
        .fillColor(palette.bannerTitle)
        .text(safeTitle, margin + 14, bannerY + (onePage ? 16 : 21), {
          width: contentWidth - 28,
        });

      doc.x = margin;
      doc.y = bannerY + bannerHeight + (onePage ? 7 : 14);

      const normalizedBannerTitle = safeTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "");
      let skippedDuplicateTitle = false;
      const lines = String(markdown || "").split(/\r?\n/);
      let i = 0;

      while (i < lines.length) {
        const rawLine = lines[i];
        const line = rawLine.trimEnd();
        const trimmed = line.trim();

        // Fenced Code Block
        if (/^```/.test(trimmed)) {
          const lang = trimmed.slice(3).trim();
          const codeLines = [];
          i += 1;
          while (i < lines.length && !/^```/.test(lines[i].trim())) {
            codeLines.push(toWinAnsiSafe(lines[i]));
            i += 1;
          }
          i += 1; // skip closing fence

          const codeText = codeLines.join("\n") || " ";
          const codeFontSize = Math.max(7.8, bodySize - 1.1);
          doc.font("Courier").fontSize(codeFontSize);
          const textH = doc.heightOfString(codeText, {
            width: contentWidth - 20,
            lineGap: 1.5,
          });
          const headerSpace = lang ? 14 : 0;
          const boxH = Math.min(
            textH + 16 + headerSpace,
            doc.page.height - margin * 2 - 40,
          );

          ensureSpace(doc, boxH + 8, margin);
          const boxY = doc.y;
          doc
            .roundedRect(margin, boxY, contentWidth, boxH, 5)
            .fillAndStroke("#f8fafc", "#cbd5e1");
          doc.rect(margin, boxY, 3, boxH).fill(palette.accent);

          if (lang) {
            doc
              .font("Helvetica-Bold")
              .fontSize(7)
              .fillColor(palette.accent)
              .text(lang.toUpperCase(), margin + 10, boxY + 6);
          }

          doc
            .font("Courier")
            .fontSize(codeFontSize)
            .fillColor("#1e293b")
            .text(codeText, margin + 10, boxY + 8 + headerSpace, {
              width: contentWidth - 20,
              lineGap: 1.5,
            });

          doc.x = margin;
          doc.y = boxY + boxH + (onePage ? 5 : 8);
          continue;
        }

        // Markdown Table
        if (trimmed.startsWith("|") && trimmed.includes("|", 1)) {
          const tableRows = [];
          while (i < lines.length && lines[i].trim().startsWith("|")) {
            const rowTrimmed = lines[i].trim();
            if (!/^\|?[\s:-]+(\|[\s:-]+)+\|?$/.test(rowTrimmed)) {
              const cells = rowTrimmed
                .replace(/^\|/, "")
                .replace(/\|$/, "")
                .split("|")
                .map((c) => c.trim());
              tableRows.push(cells);
            }
            i += 1;
          }
          renderTable(doc, tableRows, {
            margin,
            contentWidth,
            fontSize: bodySize,
            palette,
            onePage,
          });
          continue;
        }

        if (!trimmed) {
          doc.moveDown(onePage ? 0.22 : 0.42);
          i += 1;
          continue;
        }

        if (/^---+$/.test(trimmed)) {
          doc
            .moveDown(0.2)
            .strokeColor("#e2e8f0")
            .lineWidth(0.75)
            .moveTo(margin, doc.y)
            .lineTo(doc.page.width - margin, doc.y)
            .stroke()
            .moveDown(0.3);
          i += 1;
          continue;
        }

        // Headings
        const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
        if (headingMatch) {
          const level = headingMatch[1].length;
          const headingText = toWinAnsiSafe(
            cleanMarkdownLinks(headingMatch[2]),
          ).replace(/\*\*|__|\*|`/g, "");
          const normalizedHeading = headingText
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "");
          if (
            !skippedDuplicateTitle &&
            normalizedHeading &&
            normalizedHeading === normalizedBannerTitle
          ) {
            skippedDuplicateTitle = true;
            i += 1;
            continue;
          }
          const size =
            level === 1
              ? bodySize + 3.2
              : level === 2
                ? bodySize + 1.8
                : bodySize + 0.8;

          if (level <= 2) {
            doc.font("Helvetica-Bold").fontSize(size);
            const h = doc.heightOfString(headingText, {
              width: contentWidth - 18,
            });
            const cardH = h + (onePage ? 7 : 10);
            const topGap = doc.y > margin + 12 ? (onePage ? 3 : 6) : 0;
            const broke = ensureSpace(doc, topGap + cardH + 34, margin);
            if (!broke && topGap > 0) doc.y += topGap;
            const y = doc.y;
            doc
              .roundedRect(margin, y, contentWidth, cardH, 3)
              .fill(palette.sectionBg);
            doc.rect(margin, y, 3, cardH).fill(palette.accent);
            doc
              .font("Helvetica-Bold")
              .fontSize(size)
              .fillColor(palette.sectionText)
              .text(headingText, margin + 10, y + (onePage ? 3.5 : 5), {
                width: contentWidth - 18,
              });
            doc.x = margin;
            doc.y = y + cardH + (onePage ? 3 : 5);
          } else {
            doc.font("Helvetica-Bold").fontSize(size);
            const h = doc.heightOfString(headingText, {
              width: contentWidth,
              lineGap,
            });
            const topGap = doc.y > margin + 12 ? (onePage ? 2 : 4) : 0;
            const broke = ensureSpace(doc, topGap + h + 28, margin);
            if (!broke && topGap > 0) doc.y += topGap;
            doc
              .font("Helvetica-Bold")
              .fontSize(size)
              .fillColor(palette.bannerSub)
              .text(headingText, { width: contentWidth, lineGap });
            doc.x = margin;
          }
          i += 1;
          continue;
        }

        // Bullet List
        const bulletMatch = line.match(/^(\s*)[-*•]\s+(.+)$/);
        if (bulletMatch) {
          const depth = Math.min(
            2,
            Math.floor((bulletMatch[1] || "").length / 2),
          );
          const leftPad = margin + 8 + depth * 12;
          const itemWidth = contentWidth - (leftPad - margin) - 11;
          const runs = parseInlineRuns(bulletMatch[2]);
          const itemH = measureRunsHeight(doc, runs, {
            fontSize: bodySize,
            lineGap,
            width: itemWidth,
          });
          const maxContentH = doc.page.height - margin * 2 - 36;
          if (itemH <= maxContentH) {
            ensureSpace(doc, itemH + 4, margin);
          }
          const bulletY = doc.y;
          doc
            .font("Helvetica-Bold")
            .fontSize(bodySize)
            .fillColor(palette.accent)
            .text("•", leftPad, bulletY, { lineBreak: false });
          doc.x = leftPad + 11;
          doc.y = bulletY;
          renderInlineRuns(doc, runs, {
            fontSize: bodySize,
            lineGap,
            width: itemWidth,
            codeColor: palette.codeText,
          });
          doc.x = margin;
          i += 1;
          continue;
        }

        // Numbered List
        const numMatch = line.match(/^(\s*)(\d+[.)])\s+(.+)$/);
        if (numMatch) {
          const depth = Math.min(2, Math.floor((numMatch[1] || "").length / 2));
          const leftPad = margin + 6 + depth * 12;
          const numLabel = numMatch[2];
          const itemWidth = contentWidth - (leftPad - margin) - 18;
          const runs = parseInlineRuns(numMatch[3]);
          const itemH = measureRunsHeight(doc, runs, {
            fontSize: bodySize,
            lineGap,
            width: itemWidth,
          });
          const maxContentH = doc.page.height - margin * 2 - 36;
          if (itemH <= maxContentH) {
            ensureSpace(doc, itemH + 4, margin);
          }
          const startY = doc.y;
          doc
            .font("Helvetica-Bold")
            .fontSize(bodySize)
            .fillColor(palette.accent)
            .text(numLabel, leftPad, startY, { lineBreak: false });
          doc.x = leftPad + 18;
          doc.y = startY;
          renderInlineRuns(doc, runs, {
            fontSize: bodySize,
            lineGap,
            width: itemWidth,
            codeColor: palette.codeText,
          });
          doc.x = margin;
          i += 1;
          continue;
        }

        // Blockquote / Callout
        if (trimmed.startsWith(">")) {
          const quoteText = trimmed.replace(/^>\s?/, "");
          const runs = parseInlineRuns(quoteText);
          doc.font("Helvetica-Oblique").fontSize(bodySize);
          const estH =
            doc.heightOfString(toWinAnsiSafe(quoteText), {
              width: contentWidth - 22,
              lineGap,
            }) + 10;
          ensureSpace(doc, estH + 4, margin);
          const qY = doc.y;
          doc
            .roundedRect(margin, qY, contentWidth, estH, 4)
            .fill(palette.quoteBg);
          doc.rect(margin, qY, 3, estH).fill(palette.accent);
          doc.x = margin + 12;
          doc.y = qY + 5;
          renderInlineRuns(doc, runs, {
            fontSize: bodySize,
            lineGap,
            width: contentWidth - 22,
            baseColor: "#4b5563",
            codeColor: palette.codeText,
          });
          doc.x = margin;
          doc.y = Math.max(doc.y, qY + estH) + (onePage ? 2 : 4);
          i += 1;
          continue;
        }

        // Regular paragraph with rich inline bold / code / italic
        const runs = parseInlineRuns(trimmed);
        renderInlineRuns(doc, runs, {
          fontSize: bodySize,
          lineGap,
          width: contentWidth,
          codeColor: palette.codeText,
        });
        doc.x = margin;
        i += 1;
      }

      // Draw crisp footers on all buffered pages without triggering page breaks
      const pageRange = doc.bufferedPageRange();
      const totalPages = pageRange.count;
      pageCount = totalPages;
      for (let p = 0; p < totalPages; p += 1) {
        doc.switchToPage(p);
        const oldBottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        const footerY = doc.page.height - 20;
        doc
          .strokeColor("#e2e8f0")
          .lineWidth(0.5)
          .moveTo(margin, footerY - 5)
          .lineTo(doc.page.width - margin, footerY - 5)
          .stroke();
        doc
          .font("Helvetica")
          .fontSize(7.2)
          .fillColor("#94a3b8")
          .text(`Loom AI  |  ${palette.name}`, margin, footerY, {
            lineBreak: false,
          });
        const pageStr = `Page ${p + 1} of ${totalPages}`;
        const strW = doc.widthOfString(pageStr);
        doc
          .font("Helvetica")
          .fontSize(7.2)
          .fillColor("#94a3b8")
          .text(pageStr, doc.page.width - margin - strW, footerY, {
            lineBreak: false,
          });
        doc.page.margins.bottom = oldBottom;
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

const WORD_TO_PAGE_COUNT = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};

function parseRequestedPdfPages(message = "") {
  const match = String(message || "").match(
    /\b(one|two|three|four|five|\d{1,2})\s*-?\s*pages?\b/i,
  );
  if (!match) return null;
  const token = match[1].toLowerCase();
  const num = WORD_TO_PAGE_COUNT[token] ?? Number(token);
  if (!Number.isFinite(num) || num < 1 || num > 20) return null;
  return Math.floor(num);
}

const COMPACT_READABLE_PRESETS = [
  { bodySize: 9.2, lineGap: 1.6, margin: 32, onePage: true },
  { bodySize: 8.3, lineGap: 1.2, margin: 28, onePage: true },
  { bodySize: 7.6, lineGap: 0.9, margin: 24, onePage: true },
  { bodySize: 7.2, lineGap: 0.7, margin: 22, onePage: true },
];

const STANDARD_PRESET = {
  bodySize: 10.2,
  lineGap: 3.2,
  margin: 44,
  onePage: false,
};

function buildTrimmedMarkdown(lines, keepCount, goalPages) {
  const sliced = lines.slice(0, Math.max(1, keepCount));
  // Strip any orphan headings left at the very end without body lines
  while (sliced.length > 1) {
    const tail = sliced[sliced.length - 1].trim();
    if (!tail || /^#{1,3}\s+/.test(tail) || /^---+$/.test(tail)) {
      sliced.pop();
    } else {
      break;
    }
  }
  const fenceCount = sliced.filter((l) => /^```/.test(l.trim())).length;
  if (fenceCount % 2 === 1) {
    sliced.push("```");
  }
  sliced.push(
    "",
    `_Trimmed to fit ${goalPages} ${goalPages === 1 ? "page" : "pages"}._`,
  );
  return sliced.join("\n");
}

async function buildPdfWithMeta({
  title = "Loom AI Document",
  markdown = "",
  onePage = false,
  targetPages = null,
  theme = "violet",
} = {}) {
  const goalPages =
    Number.isFinite(Number(targetPages)) && Number(targetPages) > 0
      ? Math.floor(Number(targetPages))
      : onePage
        ? 1
        : null;

  if (!goalPages) {
    return renderPdfPass({
      title,
      markdown,
      theme,
      ...STANDARD_PRESET,
    });
  }

  const presets =
    goalPages === 1
      ? COMPACT_READABLE_PRESETS
      : [STANDARD_PRESET, ...COMPACT_READABLE_PRESETS];

  let lastResult = null;
  for (const preset of presets) {
    lastResult = await renderPdfPass({
      title,
      markdown,
      theme,
      ...preset,
    });
    if (lastResult.pageCount <= goalPages) {
      return lastResult;
    }
  }

  // Even at readable minimum (7.2pt), content still spans > goalPages: trim cleanly via binary search
  const lines = String(markdown || "").split(/\r?\n/);
  if (lines.length <= 1) {
    return lastResult;
  }

  const minPreset =
    COMPACT_READABLE_PRESETS[COMPACT_READABLE_PRESETS.length - 1];
  let lo = 1;
  let hi = lines.length - 1;
  let bestFit = null;

  for (let step = 0; step < 8 && lo <= hi; step += 1) {
    const mid = Math.floor((lo + hi) / 2);
    const trimmedMd = buildTrimmedMarkdown(lines, mid, goalPages);
    const candidate = await renderPdfPass({
      title,
      markdown: trimmedMd,
      theme,
      ...minPreset,
    });
    if (candidate.pageCount <= goalPages) {
      bestFit = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return bestFit || lastResult;
}

async function buildPdfBuffer(opts = {}) {
  const { buffer } = await buildPdfWithMeta(opts);
  return buffer;
}

function suggestPdfFilename(title = "Loom Document") {
  const slug = String(title || "loom-document")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug || "loom-document"}.pdf`;
}

module.exports = {
  PDF_THEMES,
  buildPdfWithMeta,
  buildPdfBuffer,
  parseRequestedPdfPages,
  suggestPdfFilename,
  parseInlineRuns,
};
