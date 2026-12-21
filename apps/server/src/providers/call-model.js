const { chatCompletion } = require("./openai-compatible");
const { geminiCompletion } = require("./gemini");
const { getProviderConnection, getRoleConfig } = require("./registry");
const { limiter } = require("./limiter");

function isQuotaExhaustedMessage(msg = "") {
  return /daily.*limit|quota.*exceeded|insufficient_quota|limit reached for today/i.test(
    msg,
  );
}

function estimatePromptChars(messages = []) {
  let total = 0;
  for (const m of messages) {
    if (typeof m.content === "string") total += m.content.length;
    else if (Array.isArray(m.content)) {
      for (const part of m.content) {
        if (part?.text) total += part.text.length;
      }
    }
  }
  return total;
}

/**
 * Resolves a role's fallback chain from models.config.json and invokes the first healthy provider.
 * Returns { text, provider, model, usage, latencyMs } or { stream, provider, model } when stream=true.
 */
async function callModel({
  role,
  taskType,
  messages,
  json,
  stream = false,
  signal,
}) {
  const roleCfg = getRoleConfig(role, taskType);
  const temperature = roleCfg.temperature ?? 0.3;
  const useJson = typeof json === "boolean" ? json : Boolean(roleCfg.json);
  const chain = roleCfg.chain || [];
  const promptChars = estimatePromptChars(messages);

  const errors = [];

  for (const entry of chain) {
    if (signal?.aborted) {
      throw signal.reason || new Error("Request aborted");
    }

    // Groq free tier has an ~8,000 TPM cap; skip it on huge document prompts (>12k chars)
    // so we route directly to large-context providers without wasting timeout budget.
    if (entry.provider === "groq" && promptChars > 12000) {
      errors.push(
        `${entry.provider}:${entry.model} skipped (prompt exceeds 12k char TPM threshold)`,
      );
      continue;
    }

    const conn = getProviderConnection(entry.provider);
    if (!conn) continue;

    const availability = limiter.canUse(entry.provider, Date.now(), entry.model);
    if (!availability.ok) {
      errors.push(
        `${entry.provider}:${entry.model} skipped (${availability.reason})`,
      );
      continue;
    }

    const startedAt = Date.now();
    try {
      const response = await limiter.runWithSlot(
        entry.provider,
        () =>
          entry.provider === "gemini"
            ? geminiCompletion({
                apiKey: conn.apiKey,
                model: entry.model,
                messages,
                temperature,
                maxTokens: 8192,
                json: useJson,
                stream,
                signal,
              })
            : chatCompletion({
                provider: entry.provider,
                baseUrl: conn.baseUrl,
                apiKey: conn.apiKey,
                extraHeaders: conn.extraHeaders,
                model: entry.model,
                messages,
                temperature,
                json: useJson,
                stream,
                signal,
              }),
        signal,
      );

      if (stream) {
        const provider = entry.provider;
        const model = entry.model;
        const iterator = response.stream[Symbol.asyncIterator]();

        // Wait for the first non-empty text chunk before committing to this provider
        // so an empty stream or immediate stream error still triggers fallback.
        let firstStep;
        try {
          do {
            firstStep = await iterator.next();
          } while (!firstStep.done && !firstStep.value?.text);

          if (firstStep.done) {
            throw new Error(`${provider} stream ended without output`);
          }
        } catch (streamInitErr) {
          if (signal?.aborted) throw streamInitErr;
          limiter.recordError(provider, streamInitErr);
          errors.push(`${provider}:${model} failed (${streamInitErr.message})`);
          continue;
        }

        async function* trackedStream() {
          let fullText = firstStep.value.text || "";
          let finalUsage = firstStep.value.usage || null;
          yield firstStep.value;

          try {
            while (true) {
              const step = await iterator.next();
              if (step.done) {
                if (step.value?.usage) finalUsage = step.value.usage;
                break;
              }
              const chunk = step.value;
              if (chunk.usage) finalUsage = chunk.usage;
              if (chunk.text) {
                fullText += chunk.text;
                yield chunk;
              }
            }
            limiter.recordSuccess(provider, {
              headers: response.headers,
              usage: finalUsage,
              model,
            });
          } catch (err) {
            if (!signal?.aborted) {
              limiter.recordError(provider, err);
            }
            throw err;
          }
          return {
            text: fullText,
            provider,
            model,
            usage: finalUsage,
            latencyMs: Date.now() - startedAt,
          };
        }

        return {
          stream: trackedStream(),
          provider,
          model,
        };
      }

      limiter.recordSuccess(entry.provider, {
        headers: response.headers,
        usage: response.usage,
        model: entry.model,
      });

      return {
        text: response.text,
        provider: entry.provider,
        model: entry.model,
        usage: response.usage,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }

      if (err.status === 429) {
        if (isQuotaExhaustedMessage(err.message)) {
          limiter.markQuotaExhausted(entry.provider);
        } else {
          limiter.recordRateLimit(entry.provider, {
            headers: err.headers,
            message: err.message,
            model: entry.model,
          });
        }
      } else {
        limiter.recordError(entry.provider, err);
      }

      errors.push(`${entry.provider}:${entry.model} failed (${err.message})`);
    }
  }

  const summary =
    errors.length > 0 ? errors.join("; ") : "no configured providers in chain";
  const finalErr = new Error(
    `All providers failed for ${role}${taskType ? `/${taskType}` : ""}: ${summary}`,
  );
  finalErr.statusCode = 503;
  throw finalErr;
}

module.exports = { callModel };
