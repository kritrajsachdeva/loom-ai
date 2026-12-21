const express = require("express");
const { validateEnv } = require("../config/env");
const { limiter } = require("../providers/limiter");
const { getProviderConnection } = require("../providers/registry");

const router = express.Router();

let openRouterCache = { fetchedAt: 0, data: null };
const CACHE_TTL_MS = 30 * 1000;

async function fetchOpenRouterQuota() {
  const conn = getProviderConnection("openrouter");
  if (!conn) return null;

  const now = Date.now();
  if (openRouterCache.data && now - openRouterCache.fetchedAt < CACHE_TTL_MS) {
    return openRouterCache.data;
  }

  try {
    const res = await fetch("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: `Bearer ${conn.apiKey}` },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return openRouterCache.data;
    const json = await res.json();
    openRouterCache = { fetchedAt: now, data: json?.data || null };
    return openRouterCache.data;
  } catch {
    return openRouterCache.data;
  }
}

router.get("/", async (req, res) => {
  const env = validateEnv();
  const providers = limiter.getProviderStatuses();

  const orKeyInfo = await fetchOpenRouterQuota();
  if (orKeyInfo && providers.openrouter) {
    const daily = orKeyInfo.free_model_daily_requests;
    if (daily && typeof daily.limit === "number") {
      const rem =
        daily.remaining ?? Math.max(0, daily.limit - (daily.used ?? 0));
      providers.openrouter.rpd = daily.limit;
      providers.openrouter.requestsToday = daily.used ?? 0;
      providers.openrouter.remainingRequests = rem;
      providers.openrouter.remainingPct =
        daily.limit > 0
          ? Math.max(0, Math.min(100, Math.round((rem / daily.limit) * 100)))
          : null;
      providers.openrouter.quotaSource = "provider_api";
    }
    if (typeof orKeyInfo.is_free_tier === "boolean") {
      providers.openrouter.isFreeTier = orKeyInfo.is_free_tier;
    }
    if (orKeyInfo.limit_remaining != null) {
      providers.openrouter.creditsRemaining = orKeyInfo.limit_remaining;
    }
  }

  const activeList = Object.values(providers).filter(
    (p) => p.configured && !p.excludedByPrivacy,
  );
  const pctValues = activeList
    .map((p) => p.remainingPct)
    .filter((v) => typeof v === "number");
  const overallRemainingPct =
    pctValues.length > 0
      ? Math.round(pctValues.reduce((a, b) => a + b, 0) / pctValues.length)
      : 100;
  const earliestRefreshAt =
    activeList
      .map((p) => p.resetAt)
      .filter(Boolean)
      .sort()[0] || null;

  const readyCount = Object.values(providers).filter(
    (p) => p.status === "ready",
  ).length;

  res.json({
    success: true,
    data: {
      status: readyCount > 0 ? "ok" : "degraded",
      activeProviders: env.activeProviders,
      readyProvidersCount: readyCount,
      overallRemainingPct,
      earliestRefreshAt,
      classifierEnabled: env.CLASSIFIER_ENABLED,
      excludeTrainingProviders: env.EXCLUDE_TRAINING_PROVIDERS,
      demoMode: env.DEMO_MODE,
      providers,
      timestamp: new Date().toISOString(),
    },
  });
});

module.exports = router;
