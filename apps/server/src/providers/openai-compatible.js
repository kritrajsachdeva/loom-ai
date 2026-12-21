/**
 * Unified OpenAI-compatible HTTP client built on native fetch.
 * Supports both JSON/text completions and SSE streaming.
 */

function normalizeUsage(rawUsage) {
  if (!rawUsage || typeof rawUsage !== "object") return null;
  const tokensIn = Number(rawUsage.prompt_tokens ?? rawUsage.input_tokens ?? 0);
  const tokensOut = Number(
    rawUsage.completion_tokens ?? rawUsage.output_tokens ?? 0,
  );
  const totalTokens = Number(rawUsage.total_tokens ?? tokensIn + tokensOut);
  const neurons =
    rawUsage.neurons != null && Number.isFinite(Number(rawUsage.neurons))
      ? Number(rawUsage.neurons)
      : null;
  return {
    tokensIn,
    tokensOut,
    totalTokens,
    ...(neurons !== null ? { neurons } : {}),
  };
}

function buildError(provider, status, bodyText, headers) {
  let detail = bodyText;
  try {
    const parsed = JSON.parse(bodyText);
    detail =
      parsed?.error?.message ||
      parsed?.error?.metadata?.raw ||
      parsed?.message ||
      parsed?.detail ||
      bodyText;
  } catch {
    // Keep raw text when response body is not JSON
  }
  const err = new Error(
    `${provider} API error (${status}): ${String(detail).slice(0, 300)}`,
  );
  err.status = status;
  err.headers = headers;
  err.provider = provider;
  return err;
}

async function* parseSseStream(body, provider) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let lastUsage = null;
  let sawTerminal = false;
  let yieldedText = false;

  const parseLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(":")) return null;
    if (!trimmed.startsWith("data:")) return null;

    const payload = trimmed.slice(5).trim();
    if (payload === "[DONE]") {
      sawTerminal = true;
      return { doneMarker: true };
    }

    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      return null;
    }

    if (parsed.error) {
      throw buildError(
        provider,
        parsed.error.code || 500,
        JSON.stringify(parsed),
        null,
      );
    }

    if (parsed.usage) {
      lastUsage = normalizeUsage(parsed.usage);
    }

    if (parsed?.choices?.[0]?.finish_reason) {
      sawTerminal = true;
    }

    const delta = parsed?.choices?.[0]?.delta?.content;
    if (typeof delta === "string" && delta.length > 0) {
      return { text: delta };
    }
    if (parsed.usage) {
      return { text: "", usage: lastUsage };
    }
    return null;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";

      for (const line of lines) {
        const event = parseLine(line);
        if (event?.doneMarker) return { usage: lastUsage };
        if (event && (event.text || event.usage)) {
          if (event.text) yieldedText = true;
          yield { text: event.text || "", usage: event.usage || lastUsage };
        }
      }
    }

    if (buffer.trim()) {
      const event = parseLine(buffer);
      if (event?.doneMarker) return { usage: lastUsage };
      if (event && (event.text || event.usage)) {
        if (event.text) yieldedText = true;
        yield { text: event.text || "", usage: event.usage || lastUsage };
      }
    }

    if (yieldedText && !sawTerminal) {
      throw new Error(
        `${provider} stream closed prematurely before completion`,
      );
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

async function chatCompletion({
  provider,
  baseUrl,
  apiKey,
  extraHeaders = {},
  model,
  messages,
  temperature = 0.3,
  maxTokens = 4096,
  json = false,
  stream = false,
  signal,
}) {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const payload = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: Boolean(stream),
    ...(stream ? { stream_options: { include_usage: true } } : {}),
  };

  if (json) {
    payload.response_format = { type: "json_object" };
  }

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    throw buildError(provider, res.status, bodyText, res.headers);
  }

  if (stream) {
    if (!res.body) {
      throw new Error(`${provider} returned empty response stream`);
    }
    return {
      stream: parseSseStream(res.body, provider),
      headers: res.headers,
    };
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== "string") {
    const err = new Error(`${provider} returned invalid completion shape`);
    err.status = 502;
    throw err;
  }

  return {
    text,
    usage: normalizeUsage(data.usage),
    headers: res.headers,
  };
}

module.exports = {
  chatCompletion,
  parseSseStream,
  normalizeUsage,
};
