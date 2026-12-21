/**
 * Native Google Gemini REST client built on fetch (`generateContent` / `streamGenerateContent`).
 * Avoids truncation issues observed on Gemini's OpenAI-compatible streaming shim on large contexts.
 */

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

function buildGeminiError(status, bodyText, headers) {
  let detail = bodyText;
  try {
    const parsed = JSON.parse(bodyText);
    detail = parsed?.error?.message || parsed?.message || bodyText;
  } catch {
    // Keep raw text when response body is not JSON
  }
  const err = new Error(
    `gemini API error (${status}): ${String(detail).slice(0, 300)}`,
  );
  err.status = status;
  err.headers = headers;
  err.provider = "gemini";
  return err;
}

function normalizeGeminiUsage(usageMetadata) {
  if (!usageMetadata || typeof usageMetadata !== "object") return null;
  const tokensIn = Number(usageMetadata.promptTokenCount ?? 0);
  const tokensOut = Number(usageMetadata.candidatesTokenCount ?? 0);
  const totalTokens = Number(
    usageMetadata.totalTokenCount ?? tokensIn + tokensOut,
  );
  return { tokensIn, tokensOut, totalTokens };
}

function toGeminiParts(content) {
  if (typeof content === "string") {
    return [{ text: content }];
  }
  if (!Array.isArray(content)) {
    return [{ text: String(content || "") }];
  }

  const parts = [];
  for (const item of content) {
    if (item?.type === "text" && typeof item.text === "string") {
      parts.push({ text: item.text });
    } else if (item?.type === "image_url" && item?.image_url?.url) {
      const match = String(item.image_url.url).match(
        /^data:([^;]+);base64,(.+)$/,
      );
      if (match) {
        parts.push({
          inlineData: {
            mimeType: match[1],
            data: match[2],
          },
        });
      }
    }
  }
  return parts.length > 0 ? parts : [{ text: "" }];
}

function convertMessagesToGeminiPayload(
  messages = [],
  { temperature = 0.3, maxTokens = 8192, json = false } = {},
) {
  const systemParts = [];
  const contents = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      const txt =
        typeof msg.content === "string"
          ? msg.content
          : JSON.stringify(msg.content);
      if (txt) systemParts.push({ text: txt });
      continue;
    }
    contents.push({
      role: msg.role === "assistant" ? "model" : "user",
      parts: toGeminiParts(msg.content),
    });
  }

  const payload = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: Math.max(4096, Number(maxTokens) || 8192),
      ...(json ? { responseMimeType: "application/json" } : {}),
    },
  };

  if (systemParts.length > 0) {
    payload.systemInstruction = { parts: systemParts };
  }

  return payload;
}

async function* parseGeminiSseStream(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let lastUsage = null;
  let sawFinish = false;
  let yieldedText = false;

  const processLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(":") || !trimmed.startsWith("data:"))
      return null;
    const raw = trimmed.slice(5).trim();
    if (!raw || raw === "[DONE]") {
      sawFinish = true;
      return null;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (parsed.error) {
      throw buildGeminiError(
        parsed.error.code || 500,
        JSON.stringify(parsed),
        null,
      );
    }
    if (parsed.usageMetadata) {
      lastUsage = normalizeGeminiUsage(parsed.usageMetadata);
    }
    const candidate = parsed?.candidates?.[0];
    if (candidate?.finishReason) {
      sawFinish = true;
    }
    const parts = candidate?.content?.parts || [];
    const text = parts
      .map((p) => (typeof p?.text === "string" ? p.text : ""))
      .join("");
    return text || null;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";

      for (const line of lines) {
        const text = processLine(line);
        if (text) {
          yieldedText = true;
          yield { text, usage: lastUsage };
        }
      }
    }

    if (buffer.trim()) {
      const text = processLine(buffer);
      if (text) {
        yieldedText = true;
        yield { text, usage: lastUsage };
      }
    }

    if (yieldedText && !sawFinish) {
      throw new Error("gemini stream closed prematurely before completion");
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore if already released
    }
  }

  return { usage: lastUsage };
}

async function geminiCompletion({
  apiKey,
  model,
  messages,
  temperature = 0.3,
  maxTokens = 8192,
  json = false,
  stream = false,
  signal,
}) {
  const action = stream ? "streamGenerateContent?alt=sse" : "generateContent";
  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:${action}`;
  const payload = convertMessagesToGeminiPayload(messages, {
    temperature,
    maxTokens,
    json,
  });

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    throw buildGeminiError(res.status, bodyText, res.headers);
  }

  if (stream) {
    if (!res.body) {
      throw new Error("gemini returned empty response stream");
    }
    return {
      stream: parseGeminiSseStream(res.body),
      headers: res.headers,
    };
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts
    .map((p) => (typeof p?.text === "string" ? p.text : ""))
    .join("");
  if (!text && parts.length === 0) {
    const err = new Error("gemini returned invalid completion shape");
    err.status = 502;
    throw err;
  }

  return {
    text,
    usage: normalizeGeminiUsage(data.usageMetadata),
    headers: res.headers,
  };
}

module.exports = {
  geminiCompletion,
  parseGeminiSseStream,
  convertMessagesToGeminiPayload,
  normalizeGeminiUsage,
};
