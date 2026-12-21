const pLimit = require("p-limit");
const modelsConfig = require("../config/models.config.json");
const { validateEnv } = require("../config/env");

const ONE_MINUTE_MS = 60 * 1000;
const MAX_QUEUE_WAIT_MS = 2500;
const DEFAULT_COOLDOWN_MS = 15000;
const MAX_COOLDOWN_MS = 120000;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason || new Error("Aborted"));
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(signal.reason || new Error("Aborted"));
    };
    const cleanup = () => signal?.removeEventListener?.("abort", onAbort);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}

function computeNextResetMs(resetTz = "UTC", nowMs = Date.now()) {
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: resetTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const todayStr = formatter.format(new Date(nowMs));
    for (let h = 1; h <= 36; h++) {
      const candidate = nowMs + h * 3600 * 1000;
      if (formatter.format(new Date(candidate)) !== todayStr) {
        let lo = candidate - 3600 * 1000;
        let hi = candidate;
        while (hi - lo > 1000) {
          const mid = Math.floor((lo + hi) / 2);
          if (formatter.format(new Date(mid)) === todayStr) lo = mid;
          else hi = mid;
        }
        return hi;
      }
    }
  } catch {
    // Fallback to +24h UTC
  }
  return nowMs + 24 * 3600 * 1000;
}

function computeWindowStartMs(resetTz = "UTC", nowMs = Date.now()) {
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: resetTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const todayStr = formatter.format(new Date(nowMs));
    for (let h = 1; h <= 36; h++) {
      const candidate = nowMs - h * 3600 * 1000;
      if (formatter.format(new Date(candidate)) !== todayStr) {
        let lo = candidate;
        let hi = candidate + 3600 * 1000;
        while (hi - lo > 1000) {
          const mid = Math.floor((lo + hi) / 2);
          if (formatter.format(new Date(mid)) === todayStr) hi = mid;
          else lo = mid;
        }
        return hi;
      }
    }
  } catch {
    // Fallback
  }
  return nowMs - 24 * 3600 * 1000;
}

function parseRetryAfterMs(retryAfterHeader) {
  if (!retryAfterHeader) return null;
  const numeric = Number(retryAfterHeader);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.min(MAX_COOLDOWN_MS, Math.max(1000, numeric * 1000));
  }
  const dateMs = Date.parse(retryAfterHeader);
  if (!Number.isNaN(dateMs)) {
    return Math.min(MAX_COOLDOWN_MS, Math.max(1000, dateMs - Date.now()));
  }
  return null;
}

function parseHeaderNumber(headers, name) {
  const raw = headers?.get?.(name);
  if (raw == null || String(raw).trim() === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

function parseResetDurationMs(val) {
  if (!val) return null;
  const raw = String(val).trim();
  const msOnly = raw.match(/^([\d.]+)\s*ms$/i);
  if (msOnly) return Math.ceil(parseFloat(msOnly[1]));

  let totalMs = 0;
  let matched = false;
  for (const part of raw.matchAll(/([\d.]+)\s*(h|m|s)/gi)) {
    matched = true;
    const n = parseFloat(part[1]);
    const unit = part[2].toLowerCase();
    if (unit === "h") totalMs += n * 3600 * 1000;
    else if (unit === "m") totalMs += n * 60 * 1000;
    else if (unit === "s") totalMs += n * 1000;
  }
  if (matched) return Math.ceil(totalMs);

  const num = Number(raw);
  if (Number.isFinite(num)) return Math.ceil(num * 1000);
  return null;
}

function getOptionalDb() {
  if (process.env.NODE_ENV === "test") return null;
  try {
    const { hasActiveDb, getDb } = require("../db/db");
    return hasActiveDb() ? getDb() : null;
  } catch {
    return null;
  }
}

class ProviderLimiter {
  constructor() {
    this.states = new Map();
    this.hydrated = false;
    this.hydratePromise = null;
    this.resetAll();
  }

  resetAll() {
    this.states.clear();
    this.hydrated = false;
    this.hydratePromise = null;
    const now = Date.now();
    for (const [name, cfg] of Object.entries(modelsConfig.providers)) {
      this.states.set(name, {
        name,
        cfg,
        concurrency: pLimit(cfg.maxConcurrent || 2),
        rpm: cfg.rpm,
        rpd: cfg.rpd,
        tpd: cfg.tpd,
        neuronsLimit: cfg.neuronsPerDay ?? null,
        recentRequests: [],
        requestsToday: 0,
        tokensToday: 0,
        neuronsToday: 0,
        nextResetAt: computeNextResetMs(cfg.resetTz || "UTC", now),
        cooldownUntil: 0,
        consecutive429s: 0,
        lastError: null,
        headerQuota: null,
        byModel: {}, // model -> { limit, remaining, resetAt }
        externalQuota: null,
      });
    }
  }

  _recomputeHeaderQuotaFromModels(state, now = Date.now()) {
    const entries = Object.entries(state.byModel || {});
    if (entries.length === 0) {
      state.headerQuota = null;
      return;
    }

    // Roll over any individual model bucket whose reset window has passed back to full limit
    // instead of deleting the bucket (which would cause the provider total denominator to jump).
    for (const [, bucket] of entries) {
      if (bucket.resetAt && Date.parse(bucket.resetAt) <= now) {
        bucket.remaining = bucket.limit;
        bucket.resetAt = null;
      }
    }

    const buckets = Object.values(state.byModel).filter(
      (b) => typeof b.limit === "number" && b.limit > 0,
    );
    if (buckets.length === 0) {
      state.headerQuota = null;
      return;
    }

    const totalLimit = buckets.reduce((acc, b) => acc + b.limit, 0);
    const totalRemaining = buckets.reduce(
      (acc, b) => acc + Math.max(0, Math.min(b.limit, b.remaining)),
      0,
    );
    const futureResets = buckets
      .map((b) => b.resetAt)
      .filter((ts) => ts && Date.parse(ts) > now)
      .sort();

    state.headerQuota = {
      ...(state.headerQuota || {}),
      requestsLimit: totalLimit,
      remainingRequests: totalRemaining,
      requestsResetAt: futureResets[0] || null,
    };
  }

  async ensureHydrated() {
    if (this.hydrated) return;
    if (this.hydratePromise) return this.hydratePromise;
    const db = getOptionalDb();
    if (!db) return;

    this.hydratePromise = (async () => {
      const now = Date.now();
      try {
        const res = await db.query(
          "SELECT provider, data_json, reset_at FROM provider_quotas WHERE user_id = $1",
          ["__global__"],
        );
        for (const row of res.rows) {
          const state = this.states.get(row.provider);
          if (!state) continue;
          const resetMs = Date.parse(row.reset_at);
          const saved = JSON.parse(row.data_json || "{}");

          const cleanedModels = {};
          for (const [mKey, bucket] of Object.entries(saved.byModel || {})) {
            if (bucket && typeof bucket.limit === "number" && bucket.limit > 0) {
              if (bucket.resetAt && Date.parse(bucket.resetAt) <= now) {
                cleanedModels[mKey] = {
                  limit: bucket.limit,
                  remaining: bucket.limit,
                  resetAt: null,
                };
              } else {
                cleanedModels[mKey] = bucket;
              }
            }
          }
          state.byModel = cleanedModels;

          if (saved.headerQuota) {
            state.headerQuota = saved.headerQuota;
          }
          this._recomputeHeaderQuotaFromModels(state, now);

          const expired = !Number.isNaN(resetMs) && now >= resetMs;
          if (!expired) {
            state.requestsToday = saved.requestsToday ?? state.requestsToday;
            state.tokensToday = saved.tokensToday ?? state.tokensToday;
            state.neuronsToday = saved.neuronsToday ?? state.neuronsToday;
            if (!Number.isNaN(resetMs)) state.nextResetAt = resetMs;
          }
        }

        for (const state of this.states.values()) {
          const windowStartIso = new Date(
            computeWindowStartMs(state.cfg.resetTz || "UTC", now),
          ).toISOString();
          const aggRes = await db.query(
            `SELECT COUNT(*)::int AS cnt,
                    COALESCE(SUM(COALESCE(tokens_in, 0) + COALESCE(tokens_out, 0)), 0)::int AS tok
             FROM subtasks
             WHERE provider = $1 AND created_at >= $2`,
            [state.name, windowStartIso],
          );
          const agg = aggRes.rows[0];
          if (agg) {
            if (state.requestsToday < Number(agg.cnt || 0)) {
              state.requestsToday = Number(agg.cnt || 0);
            }
            if (state.tokensToday < Number(agg.tok || 0)) {
              state.tokensToday = Number(agg.tok || 0);
            }
          }
        }
        this.hydrated = true;
      } catch {
        // Ignore if table not ready yet
      } finally {
        this.hydratePromise = null;
      }
    })();

    return this.hydratePromise;
  }

  _persistState(state) {
    const db = getOptionalDb();
    if (!db) return;
    db.query(
      `INSERT INTO provider_quotas (user_id, provider, data_json, reset_at, updated_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT(user_id, provider) DO UPDATE SET
         data_json = excluded.data_json,
         reset_at = excluded.reset_at,
         updated_at = excluded.updated_at`,
      [
        "__global__",
        state.name,
        JSON.stringify({
          requestsToday: state.requestsToday,
          tokensToday: state.tokensToday,
          neuronsToday: state.neuronsToday,
          headerQuota: state.headerQuota,
          byModel: state.byModel,
        }),
        new Date(state.nextResetAt).toISOString(),
        new Date().toISOString(),
      ],
    ).catch(() => {});
  }

  _rolloverIfNeeded(state, now = Date.now()) {
    let changed = false;

    if (now >= state.nextResetAt) {
      state.requestsToday = 0;
      state.tokensToday = 0;
      state.neuronsToday = 0;
      state.externalQuota = null;
      state.nextResetAt = computeNextResetMs(state.cfg.resetTz || "UTC", now);
      changed = true;
    }

    // Check individual model reset timestamps (Groq sliding RPD windows)
    for (const bucket of Object.values(state.byModel)) {
      if (bucket.resetAt && Date.parse(bucket.resetAt) <= now) {
        bucket.remaining = bucket.limit;
        bucket.resetAt = null;
        changed = true;
      }
    }

    if (changed) {
      this._recomputeHeaderQuotaFromModels(state, now);
      this._persistState(state);
    }

    state.recentRequests = state.recentRequests.filter(
      (ts) => now - ts < ONE_MINUTE_MS,
    );
  }

  isConfigured(providerName) {
    const env = validateEnv();
    const cfg = modelsConfig.providers[providerName];
    if (!cfg) return false;
    const hasKey = Boolean(env[cfg.keyEnv]?.trim());
    const hasAccount = cfg.accountEnv
      ? Boolean(env[cfg.accountEnv]?.trim())
      : true;
    return hasKey && hasAccount;
  }

  isExcludedByPrivacy(providerName) {
    const env = validateEnv();
    const cfg = modelsConfig.providers[providerName];
    if (!cfg) return false;
    return Boolean(
      env.EXCLUDE_TRAINING_PROVIDERS &&
      (cfg.trainsOnPrompts === true || cfg.trainsOnPrompts === "varies"),
    );
  }

  canUse(providerName, now = Date.now(), model = null) {
    if (
      !this.isConfigured(providerName) ||
      this.isExcludedByPrivacy(providerName)
    ) {
      return { ok: false, reason: "disabled" };
    }
    const state = this.states.get(providerName);
    if (!state) return { ok: false, reason: "unknown" };

    this._rolloverIfNeeded(state, now);

    if (state.cooldownUntil > now) {
      return { ok: false, reason: "cooling_down", until: state.cooldownUntil };
    }

    const modelBuckets = Object.values(state.byModel);
    if (model && state.byModel[model]) {
      const mb = state.byModel[model];
      if (mb.remaining <= 0 && mb.resetAt && Date.parse(mb.resetAt) > now) {
        return {
          ok: false,
          reason: "out_of_quota",
          until: Date.parse(mb.resetAt),
        };
      }
    }

    if (modelBuckets.length > 0) {
      const allExhausted = modelBuckets.every(
        (b) => b.remaining <= 0 && b.resetAt && Date.parse(b.resetAt) > now,
      );
      if (allExhausted) {
        return { ok: false, reason: "out_of_quota", until: state.nextResetAt };
      }
    } else if (state.rpd !== null && state.requestsToday >= state.rpd) {
      return { ok: false, reason: "out_of_quota", until: state.nextResetAt };
    }

    if (state.tpd !== null && state.tokensToday >= state.tpd) {
      return { ok: false, reason: "out_of_quota", until: state.nextResetAt };
    }
    if (
      state.neuronsLimit !== null &&
      state.neuronsToday >= state.neuronsLimit
    ) {
      return { ok: false, reason: "out_of_quota", until: state.nextResetAt };
    }
    return { ok: true };
  }

  async runWithSlot(providerName, fn, signal) {
    const check = this.canUse(providerName);
    if (!check.ok) {
      const err = new Error(
        `Provider ${providerName} unavailable (${check.reason})`,
      );
      err.providerUnavailable = true;
      err.reason = check.reason;
      throw err;
    }

    const state = this.states.get(providerName);
    return state.concurrency(async () => {
      const now = Date.now();
      this._rolloverIfNeeded(state, now);

      if (state.rpm !== null && state.recentRequests.length >= state.rpm) {
        const oldest = state.recentRequests[0];
        const waitMs = oldest + ONE_MINUTE_MS - now + 25;
        if (waitMs > 0 && waitMs <= MAX_QUEUE_WAIT_MS) {
          await sleep(waitMs, signal);
          this._rolloverIfNeeded(state, Date.now());
        } else if (waitMs > MAX_QUEUE_WAIT_MS) {
          const err = new Error(`Provider ${providerName} RPM limit reached`);
          err.status = 429;
          throw err;
        }
      }

      state.recentRequests.push(Date.now());
      state.requestsToday += 1;
      this._persistState(state);
      return fn();
    });
  }

  recordSuccess(providerName, { headers, usage, model } = {}) {
    const state = this.states.get(providerName);
    if (!state) return;

    state.consecutive429s = 0;
    state.lastError = null;
    if (usage?.totalTokens) {
      state.tokensToday += usage.totalTokens;
    }
    this._syncHeaders(state, headers, model, usage);
    this._persistState(state);
  }

  recordRateLimit(providerName, { headers, message, model } = {}) {
    const state = this.states.get(providerName);
    if (!state) return;

    state.consecutive429s += 1;
    state.lastError = message || "HTTP 429 Rate limited";

    const retryAfter =
      headers?.get?.("retry-after") || headers?.["retry-after"];
    const headerCooldown = parseRetryAfterMs(retryAfter);
    const jitter = Math.floor(Math.random() * 1000);
    const backoff = Math.min(
      MAX_COOLDOWN_MS,
      DEFAULT_COOLDOWN_MS * Math.pow(2, state.consecutive429s - 1) + jitter,
    );
    state.cooldownUntil = Date.now() + (headerCooldown || backoff);
    this._syncHeaders(state, headers, model);
    this._persistState(state);
  }

  recordError(providerName, err) {
    const state = this.states.get(providerName);
    if (!state) return;
    state.lastError = err?.message || "Unknown provider error";
  }

  markQuotaExhausted(providerName) {
    const state = this.states.get(providerName);
    if (!state) return;
    if (state.rpd !== null) {
      state.requestsToday = state.rpd;
    } else {
      state.cooldownUntil = state.nextResetAt;
    }
    this._persistState(state);
  }

  syncExternalQuota(
    providerName,
    { rpd, requestsToday, remainingRequests, isFreeTier, creditsRemaining } = {},
  ) {
    const state = this.states.get(providerName);
    if (!state) return;

    if (typeof rpd === "number" && rpd > 0) {
      state.rpd = rpd;
    }
    if (typeof requestsToday === "number" && requestsToday >= 0) {
      state.requestsToday = Math.max(state.requestsToday, requestsToday);
    }
    state.externalQuota = {
      ...(typeof rpd === "number" ? { rpd } : {}),
      ...(typeof remainingRequests === "number" ? { remainingRequests } : {}),
      ...(typeof requestsToday === "number" ? { requestsToday } : {}),
      ...(typeof isFreeTier === "boolean" ? { isFreeTier } : {}),
      ...(creditsRemaining != null ? { creditsRemaining } : {}),
    };
    this._persistState(state);
  }

  _syncHeaders(state, headers, model, usage = null) {
    const now = Date.now();
    const headerNeurons = parseHeaderNumber(headers, "cf-ai-neurons");
    const usageNeurons =
      usage?.neurons != null && Number.isFinite(Number(usage.neurons))
        ? Number(usage.neurons)
        : null;
    const neuronsDelta =
      headerNeurons !== null && headerNeurons > 0
        ? headerNeurons
        : usageNeurons !== null && usageNeurons > 0
          ? usageNeurons
          : 0;
    if (neuronsDelta > 0) {
      state.neuronsToday = Number((state.neuronsToday + neuronsDelta).toFixed(2));
    }

    if (!headers?.get) return;
    const limitReq = parseHeaderNumber(headers, "x-ratelimit-limit-requests");
    const remReq = parseHeaderNumber(headers, "x-ratelimit-remaining-requests");
    const resetReqMs = parseResetDurationMs(
      headers.get("x-ratelimit-reset-requests"),
    );
    const limitTok = parseHeaderNumber(headers, "x-ratelimit-limit-tokens");
    const remTok = parseHeaderNumber(headers, "x-ratelimit-remaining-tokens");
    const resetTokMs = parseResetDurationMs(
      headers.get("x-ratelimit-reset-tokens"),
    );

    if (limitReq !== null && limitReq > 0 && remReq !== null) {
      const modelKey = model || "default";
      state.byModel[modelKey] = {
        limit: limitReq,
        remaining: remReq,
        resetAt:
          resetReqMs != null ? new Date(now + resetReqMs).toISOString() : null,
      };

      this._recomputeHeaderQuotaFromModels(state, now);
      state.headerQuota = {
        ...(state.headerQuota || {}),
        tokensLimit:
          limitTok !== null
            ? limitTok
            : (state.headerQuota?.tokensLimit ?? null),
        remainingTokens:
          remTok !== null
            ? remTok
            : (state.headerQuota?.remainingTokens ?? null),
        tokensResetAt:
          resetTokMs != null
            ? new Date(now + resetTokMs).toISOString()
            : (state.headerQuota?.tokensResetAt ?? null),
      };
    }

    if (
      limitReq !== null &&
      limitReq > 0 &&
      remReq === 0 &&
      (!model || Object.values(state.byModel).every((b) => b.remaining <= 0))
    ) {
      const resetMs = resetReqMs || 5000;
      state.cooldownUntil = Math.max(state.cooldownUntil, now + resetMs);
    }
  }

  getProviderStatuses() {
    const now = Date.now();
    const statuses = {};
    for (const [name, state] of this.states.entries()) {
      this._rolloverIfNeeded(state, now);
      const configured = this.isConfigured(name);
      const excluded = this.isExcludedByPrivacy(name);
      const availability = this.canUse(name, now);

      let status = "ready";
      if (!configured) status = "disabled";
      else if (excluded) status = "excluded_by_privacy";
      else if (!availability.ok) status = availability.reason;

      const hq = state.headerQuota;
      const ext = state.externalQuota;
      const effectiveRequestsLimit =
        hq?.requestsLimit ?? ext?.rpd ?? state.rpd ?? null;
      const effectiveRemaining =
        hq?.remainingRequests != null
          ? hq.remainingRequests
          : ext?.remainingRequests != null
            ? ext.remainingRequests
            : effectiveRequestsLimit != null
              ? Math.max(0, effectiveRequestsLimit - state.requestsToday)
              : null;
      const effectiveUsed =
        ext?.requestsToday != null
          ? ext.requestsToday
          : effectiveRequestsLimit != null && effectiveRemaining != null
            ? Math.max(0, effectiveRequestsLimit - effectiveRemaining)
            : state.requestsToday;

      let remainingPct = null;
      if (state.neuronsLimit != null && state.neuronsLimit > 0) {
        const rawPct = Math.max(
          0,
          Math.min(
            100,
            ((state.neuronsLimit - state.neuronsToday) / state.neuronsLimit) *
              100,
          ),
        );
        remainingPct =
          state.neuronsToday > 0 && rawPct > 99
            ? Number(rawPct.toFixed(1))
            : Math.round(rawPct);
      } else if (
        effectiveRequestsLimit != null &&
        effectiveRequestsLimit > 0 &&
        effectiveRemaining != null
      ) {
        remainingPct = Math.max(
          0,
          Math.min(
            100,
            Math.round((effectiveRemaining / effectiveRequestsLimit) * 100),
          ),
        );
      }

      const quotaSource = hq
        ? "provider_headers"
        : ext
          ? "provider_api"
          : state.neuronsLimit != null
            ? "neuron_meter"
            : "local_counter";

      statuses[name] = {
        configured,
        excludedByPrivacy: excluded,
        status,
        trainsOnPrompts: state.cfg.trainsOnPrompts,
        rpm: state.rpm,
        rpmUsed: state.recentRequests.length,
        rpd: effectiveRequestsLimit,
        requestsToday: effectiveUsed,
        remainingRequests: effectiveRemaining,
        remainingPct,
        tokensLimit: hq?.tokensLimit ?? state.tpd ?? null,
        remainingTokens: hq?.remainingTokens ?? null,
        tokensToday: state.tokensToday,
        neuronsLimit: state.neuronsLimit,
        neuronsToday: state.neuronsToday,
        models: Object.keys(state.byModel).length > 0 ? state.byModel : null,
        cooldownRemainingMs:
          state.cooldownUntil > now ? state.cooldownUntil - now : 0,
        resetTz: state.cfg.resetTz || "UTC",
        resetAt:
          hq?.requestsResetAt || new Date(state.nextResetAt).toISOString(),
        quotaSource,
        ...(ext?.isFreeTier != null ? { isFreeTier: ext.isFreeTier } : {}),
        ...(ext?.creditsRemaining != null
          ? { creditsRemaining: ext.creditsRemaining }
          : {}),
      };
    }
    return statuses;
  }
}

const limiter = new ProviderLimiter();

module.exports = {
  limiter,
  ProviderLimiter,
  computeNextResetMs,
};
