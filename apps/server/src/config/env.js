const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const { z } = require("zod");
const modelsConfig = require("./models.config.json");

const REPO_ROOT = path.resolve(__dirname, "../../../../");

function loadEnvFile() {
  const candidates = [
    path.join(REPO_ROOT, ".env"),
    path.join(process.cwd(), ".env"),
    path.join(__dirname, "../../.env"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
      return candidate;
    }
  }
  return null;
}

loadEnvFile();

const booleanString = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((val) => {
    if (typeof val === "boolean") return val;
    if (typeof val === "string") return val.trim().toLowerCase() === "true";
    return false;
  });

const envSchema = z.object({
  GROQ_API_KEY: z.string().optional().default(""),
  OPENROUTER_API_KEY: z.string().optional().default(""),
  GEMINI_API_KEY: z.string().optional().default(""),
  NVIDIA_API_KEY: z.string().optional().default(""),
  CLOUDFLARE_API_TOKEN: z.string().optional().default(""),
  CLOUDFLARE_ACCOUNT_ID: z.string().optional().default(""),
  EXCLUDE_TRAINING_PROVIDERS: booleanString,
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().optional().default(""),
  DATABASE_PATH: z.string().optional().default("./data/loom.db"),
  FIREBASE_PROJECT_ID: z.string().optional().default(""),
  CORS_ORIGIN: z.string().min(1).default("http://localhost:5173"),
  MAX_INPUT_CHARS: z.coerce.number().int().positive().default(8000),
  MAX_SUBTASKS: z.coerce.number().int().min(1).max(10).default(5),
  SUBTASK_TIMEOUT_MS: z.coerce.number().int().positive().default(45000),
  RUN_TIMEOUT_MS: z.coerce.number().int().positive().default(90000),
  MERGE_BUDGET_MS: z.coerce.number().int().positive().default(25000),
  CLASSIFIER_ENABLED: booleanString,
  CLASSIFIER_TAU: z.coerce.number().min(0).max(1).default(0.85),
  DEMO_MODE: booleanString,
});

function getActiveProviders(envObj) {
  const active = [];
  for (const [name, cfg] of Object.entries(modelsConfig.providers)) {
    const hasKey = Boolean(envObj[cfg.keyEnv]?.trim());
    const hasAccount = cfg.accountEnv
      ? Boolean(envObj[cfg.accountEnv]?.trim())
      : true;
    if (!hasKey || !hasAccount) continue;
    if (
      envObj.EXCLUDE_TRAINING_PROVIDERS &&
      (cfg.trainsOnPrompts === true || cfg.trainsOnPrompts === "varies")
    ) {
      continue;
    }
    active.push(name);
  }
  return active;
}

function resolveDatabasePath(dbPath) {
  if (dbPath === ":memory:" || path.isAbsolute(dbPath)) return dbPath;
  return path.resolve(REPO_ROOT, dbPath);
}

let cachedEnv = null;

function validateEnv({ force = false, strictProviders = true } = {}) {
  if (cachedEnv && !force) return cachedEnv;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error(
      "[EnvConfig] Invalid environment variables:",
      parsed.error.flatten().fieldErrors,
    );
    if (process.env.NODE_ENV !== "test") process.exit(1);
    throw new Error("Invalid environment variables");
  }

  const env = {
    ...parsed.data,
    DATABASE_PATH: resolveDatabasePath(parsed.data.DATABASE_PATH),
  };

  if (process.env.NODE_ENV === "production") {
    if (!env.DATABASE_URL?.trim()) {
      console.error("[EnvConfig] DATABASE_URL is required in production.");
      process.exit(1);
    }
    if (!env.FIREBASE_PROJECT_ID?.trim()) {
      console.error(
        "[EnvConfig] FIREBASE_PROJECT_ID is required in production.",
      );
      process.exit(1);
    }
  }

  if (env.MERGE_BUDGET_MS >= env.RUN_TIMEOUT_MS) {
    console.error(
      "[EnvConfig] MERGE_BUDGET_MS must be smaller than RUN_TIMEOUT_MS",
    );
    if (process.env.NODE_ENV !== "test") process.exit(1);
  }

  const activeProviders = getActiveProviders(env);

  if (process.env.NODE_ENV !== "test" && strictProviders) {
    if (activeProviders.length < 2) {
      console.error(
        `[EnvConfig] At least 2 providers must be active (found ${activeProviders.length}: ${activeProviders.join(", ") || "none"}). Add API keys to .env (see .env.example).`,
      );
      process.exit(1);
    }
    if (activeProviders.length < 3) {
      console.warn(
        `[EnvConfig] Warning: only ${activeProviders.length} providers active (${activeProviders.join(", ")}). Adding a 3rd free-tier provider improves rate-limit resilience.`,
      );
    }
    console.log(`[EnvConfig] Active providers: ${activeProviders.join(", ")}`);
  }

  cachedEnv = { ...env, activeProviders };
  return cachedEnv;
}

module.exports = {
  validateEnv,
  getActiveProviders,
  REPO_ROOT,
};
