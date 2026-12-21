const { validateEnv } = require("../config/env");
const modelsConfig = require("../config/models.config.json");
const { getProviderConnection } = require("../providers/registry");

async function fetchProviderModels(providerName, conn) {
  const isCloudflare = providerName === "cloudflare";
  const url = isCloudflare
    ? `${conn.baseUrl.replace(/\/ai\/v1\/?$/, "")}/ai/models/search?task=Text%20Generation&per_page=100`
    : `${conn.baseUrl.replace(/\/+$/, "")}/models`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${conn.apiKey}`,
      ...conn.extraHeaders,
    },
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = await res.json();
  const list = isCloudflare
    ? Array.isArray(data?.result)
      ? data.result
      : []
    : Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.models)
        ? data.models
        : [];
  const ids = new Set();
  for (const m of list) {
    const raw =
      typeof m === "string"
        ? m
        : isCloudflare
          ? m.name || m.id
          : m.id || m.name;
    if (!raw) continue;
    ids.add(raw);
    if (raw.startsWith("models/")) ids.add(raw.slice(7));
  }
  return ids;
}

function collectConfiguredModels() {
  const byProvider = new Map();
  const addEntry = (role, entry) => {
    if (!byProvider.has(entry.provider)) byProvider.set(entry.provider, []);
    byProvider.get(entry.provider).push({ role, model: entry.model });
  };

  for (const entry of modelsConfig.roles.planner.chain)
    addEntry("planner", entry);
  for (const entry of modelsConfig.roles.merger.chain)
    addEntry("merger", entry);
  if (modelsConfig.roles.vision?.chain) {
    for (const entry of modelsConfig.roles.vision.chain)
      addEntry("vision", entry);
  }
  for (const [taskType, cfg] of Object.entries(
    modelsConfig.roles.specialists,
  )) {
    for (const entry of cfg.chain) addEntry(`specialist:${taskType}`, entry);
  }
  return byProvider;
}

async function main() {
  validateEnv({ strictProviders: false });
  const configured = collectConfiguredModels();
  let hasMissing = false;

  for (const [providerName, entries] of configured.entries()) {
    const conn = getProviderConnection(providerName);
    if (!conn) {
      console.log(`[SKIP] ${providerName}: API key not set`);
      continue;
    }

    try {
      const availableIds = await fetchProviderModels(providerName, conn);
      console.log(
        `[OK]   ${providerName}: fetched ${availableIds.size} models`,
      );
      for (const { role, model } of entries) {
        if (!availableIds.has(model)) {
          hasMissing = true;
          console.warn(`  [MISSING] (${role}) -> ${model}`);
        } else {
          console.log(`  [FOUND]   (${role}) -> ${model}`);
        }
      }
    } catch (err) {
      hasMissing = true;
      console.error(
        `[ERR]  ${providerName}: could not list models (${err.message})`,
      );
    }
  }

  if (hasMissing) {
    process.exitCode = 1;
  }
}

main();
