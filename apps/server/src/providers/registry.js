const modelsConfig = require("../config/models.config.json");
const { validateEnv } = require("../config/env");

function getProviderConnection(providerName) {
  const env = validateEnv();
  const cfg = modelsConfig.providers[providerName];
  if (!cfg) return null;

  const apiKey = env[cfg.keyEnv]?.trim();
  if (!apiKey) return null;

  let baseUrl = cfg.baseUrl;
  if (cfg.accountEnv) {
    const accountId = env[cfg.accountEnv]?.trim();
    if (!accountId) return null;
    baseUrl = baseUrl.replace("{accountId}", accountId);
  }

  const extraHeaders = {};
  if (providerName === "openrouter") {
    extraHeaders["HTTP-Referer"] = "https://loom-ai.local";
    extraHeaders["X-Title"] = "Loom AI";
  }

  return {
    provider: providerName,
    baseUrl,
    apiKey,
    extraHeaders,
    config: cfg,
  };
}

function getRoleConfig(role, taskType) {
  if (role === "planner" || role === "merger" || role === "vision") {
    const roleCfg = modelsConfig.roles[role];
    if (!roleCfg) throw new Error(`Unknown role: ${role}`);
    return roleCfg;
  }
  if (role === "specialist") {
    const specCfg = modelsConfig.roles.specialists?.[taskType];
    if (!specCfg) throw new Error(`Unknown specialist taskType: ${taskType}`);
    return specCfg;
  }
  throw new Error(`Invalid role: ${role}`);
}

module.exports = {
  modelsConfig,
  getProviderConnection,
  getRoleConfig,
};
