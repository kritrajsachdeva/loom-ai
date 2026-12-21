const crypto = require("crypto");
const path = require("path");
const express = require("express");
const multer = require("multer");
const mammoth = require("mammoth");
const { PDFParse } = require("pdf-parse");
const { requireSession } = require("../middleware/session");
const {
  filesIpLimiter,
  filesSessionLimiter,
} = require("../middleware/rate-limit");
const { asyncWrap } = require("../middleware/async-wrap");
const {
  buildPdfWithMeta,
  suggestPdfFilename,
} = require("../utils/pdf-builder");

const router = express.Router();
router.use(requireSession, filesIpLimiter, filesSessionLimiter);

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const MAX_TEXT_CHARS = 120000;
const MAX_PREVIEW_BINARY_BYTES = 4 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_BYTES,
    files: 5,
  },
});

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const CODE_EXT_LANG = {
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "jsx",
  ".ts": "typescript",
  ".tsx": "tsx",
  ".py": "python",
  ".java": "java",
  ".c": "c",
  ".cpp": "cpp",
  ".h": "c",
  ".go": "go",
  ".rs": "rust",
  ".sql": "sql",
  ".sh": "bash",
  ".css": "css",
  ".scss": "scss",
  ".html": "html",
  ".htm": "html",
  ".svg": "xml",
  ".xml": "xml",
  ".json": "json",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".md": "markdown",
  ".markdown": "markdown",
  ".csv": "csv",
  ".tsv": "tsv",
  ".txt": "text",
  ".log": "text",
  ".env": "bash",
  ".toml": "toml",
  ".ini": "ini",
};

function looksLikeUtf8Text(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  for (const byte of sample) {
    if (byte === 0) return false;
  }
  return true;
}

function getPreviewFormat(ext, mimeType) {
  if (ext === ".md" || ext === ".markdown") return "markdown";
  if (ext === ".html" || ext === ".htm" || ext === ".svg") return "html";
  if (ext === ".csv" || ext === ".tsv") return "csv";
  if (ext === ".xml" || mimeType.includes("xml")) return "xml";
  if (ext === ".json" || mimeType.includes("json")) return "json";
  return "code";
}

async function parseSingleFile(file) {
  const ext = path.extname(file.originalname || "").toLowerCase();
  const mime = (file.mimetype || "application/octet-stream").toLowerCase();
  const id = crypto.randomUUID();

  // Images
  if (mime.startsWith("image/") || IMAGE_EXTS.has(ext)) {
    const safeMime = mime.startsWith("image/")
      ? mime
      : `image/${ext.slice(1) || "png"}`;
    if (file.size > MAX_PREVIEW_BINARY_BYTES) {
      throw Object.assign(
        new Error(`Image "${file.originalname}" exceeds 4 MB limit.`),
        { statusCode: 400 },
      );
    }
    return {
      id,
      name: file.originalname,
      mimeType: safeMime,
      size: file.size,
      kind: "image",
      previewFormat: "image",
      dataUrl: `data:${safeMime};base64,${file.buffer.toString("base64")}`,
    };
  }

  // PDF
  if (ext === ".pdf" || mime === "application/pdf") {
    const parser = new PDFParse({ data: file.buffer });
    let text = "";
    let pageCount = null;
    try {
      const parsed = await parser.getText();
      if (Array.isArray(parsed?.pages) && parsed.pages.length > 0) {
        pageCount = parsed.total || parsed.pages.length;
        text = parsed.pages
          .map(
            (p, idx) =>
              `--- Page ${p.num || idx + 1} ---\n${String(p.text || "").trim()}`,
          )
          .join("\n\n");
      } else {
        text = (parsed?.text || "").trim();
        pageCount = parsed?.total || null;
      }
    } finally {
      await parser.destroy().catch(() => {});
    }
    return {
      id,
      name: file.originalname,
      mimeType: "application/pdf",
      size: file.size,
      kind: "pdf",
      previewFormat: "pdf",
      language: "text",
      pageCount,
      textContent: text.slice(0, MAX_TEXT_CHARS),
      dataUrl:
        file.size <= MAX_PREVIEW_BINARY_BYTES
          ? `data:application/pdf;base64,${file.buffer.toString("base64")}`
          : null,
    };
  }

  // DOCX
  if (
    ext === ".docx" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    const [rawRes, htmlRes] = await Promise.all([
      mammoth.extractRawText({ buffer: file.buffer }),
      mammoth.convertToHtml({ buffer: file.buffer }),
    ]);
    return {
      id,
      name: file.originalname,
      mimeType: mime,
      size: file.size,
      kind: "document",
      previewFormat: "html",
      language: "text",
      textContent: (rawRes.value || "").trim().slice(0, MAX_TEXT_CHARS),
      previewHtml: (htmlRes.value || "").slice(0, MAX_TEXT_CHARS),
    };
  }

  // Text / Markdown / XML / CSV / JSON / HTML / Code
  if (
    CODE_EXT_LANG[ext] ||
    mime.startsWith("text/") ||
    looksLikeUtf8Text(file.buffer)
  ) {
    const textContent = file.buffer.toString("utf8").slice(0, MAX_TEXT_CHARS);
    return {
      id,
      name: file.originalname,
      mimeType: mime,
      size: file.size,
      kind: "text",
      previewFormat: getPreviewFormat(ext, mime),
      language: CODE_EXT_LANG[ext] || "text",
      textContent,
    };
  }

  throw Object.assign(
    new Error(
      `Unsupported binary file "${file.originalname}". Upload documents, code, text, XML/CSV/JSON, PDF, DOCX, or images.`,
    ),
    { statusCode: 400 },
  );
}

router.post(
  "/extract",
  upload.array("files", 5),
  asyncWrap(async (req, res) => {
    const files = req.files || [];
    if (files.length === 0) {
      return res
        .status(400)
        .json({ success: false, error: "Please select at least one file." });
    }

    const extracted = [];
    for (const file of files) {
      extracted.push(await parseSingleFile(file));
    }

    res.json({ success: true, data: { files: extracted } });
  }),
);

router.post(
  "/pdf",
  asyncWrap(async (req, res) => {
    const title = String(req.body?.title || "Loom AI Document")
      .trim()
      .slice(0, 120);
    const content = String(req.body?.content || "").trim();
    const onePage = Boolean(req.body?.onePage);
    const targetPages = req.body?.targetPages
      ? Number(req.body.targetPages)
      : null;
    const theme = String(req.body?.theme || "violet").trim();
    if (!content) {
      return res.status(400).json({
        success: false,
        error: "Document content is required to generate PDF.",
      });
    }

    const { buffer, pageCount } = await buildPdfWithMeta({
      title,
      markdown: content,
      onePage,
      targetPages,
      theme,
    });
    const filename = suggestPdfFilename(title);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-PDF-Pages", String(pageCount || 1));
    res.setHeader(
      "Access-Control-Expose-Headers",
      "Content-Disposition, X-PDF-Pages",
    );
    res.send(buffer);
  }),
);

module.exports = router;
