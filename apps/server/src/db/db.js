const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const { validateEnv, REPO_ROOT } = require("../config/env");
const { logger } = require("../utils/logger");

let poolInstance = null;
let readyPromise = null;
let dbApi = null;

function createMemoryPool(dataDir = null) {
  const { PGlite } = require("@electric-sql/pglite");
  const pgLite = dataDir ? new PGlite(dataDir) : new PGlite();
  let queue = Promise.resolve();

  const runExclusive = (fn) => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => {});
    return next;
  };

  return {
    isMemory: true,
    async query(text, params = []) {
      await pgLite.waitReady;
      return pgLite.query(text, params);
    },
    async exec(sql) {
      await pgLite.waitReady;
      return pgLite.exec(sql);
    },
    async connect() {
      await pgLite.waitReady;
      let releaseLock;
      const acquired = new Promise((resolve) => {
        releaseLock = resolve;
      });
      const prev = queue;
      queue = queue.then(() => acquired);
      await prev;

      return {
        async query(text, params = []) {
          return pgLite.query(text, params);
        },
        async exec(sql) {
          return pgLite.exec(sql);
        },
        release() {
          releaseLock?.();
        },
      };
    },
    async end() {
      await runExclusive(async () => {
        await pgLite.waitReady;
        await pgLite.close();
      });
    },
  };
}

function createPgPool(databaseUrl) {
  const isLocal = /localhost|127\.0\.0\.1/i.test(databaseUrl);
  const hasExplicitSsl = /sslmode=/i.test(databaseUrl);
  const pool = new Pool({
    connectionString: databaseUrl,
    ...(!isLocal && !hasExplicitSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });

  return {
    isMemory: false,
    query: (text, params = []) => pool.query(text, params),
    exec: (sql) => pool.query(sql),
    connect: () => pool.connect(),
    end: () => pool.end(),
  };
}

async function runMigrations(pool) {
  const migrationsDir = path.join(__dirname, "migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  await pool.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )`,
  );

  const appliedRes = await pool.query(
    "SELECT version FROM schema_migrations",
  );
  const applied = new Set(appliedRes.rows.map((r) => r.version));

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (typeof client.exec === "function") {
        await client.exec(sql);
      } else {
        await client.query(sql);
      }
      await client.query(
        "INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)",
        [file, new Date().toISOString()],
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}

function buildDbApi(pool) {
  return {
    async query(text, params = []) {
      await readyPromise;
      return pool.query(text, params);
    },
    async withTransaction(fn) {
      await readyPromise;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    ready: () => readyPromise,
  };
}

/**
 * Initializes PostgreSQL (Neon/Postgres via DATABASE_URL) or in-memory PGlite for unit tests.
 */
function initDatabase(customTarget) {
  const env = validateEnv();
  const target = customTarget ?? env.DATABASE_URL;

  let pool;
  let label;
  if (target && typeof target === "object" && typeof target.query === "function") {
    pool = target;
    label = "custom pool";
  } else if (
    target === ":memory:" ||
    (!target && process.env.NODE_ENV === "test")
  ) {
    pool = createMemoryPool();
    label = "in-memory Postgres (PGlite)";
  } else if (typeof target === "string" && /^postgres(ql)?:\/\//i.test(target)) {
    pool = createPgPool(target);
    label = "Postgres pool";
  } else {
    const localPgDir = path.join(REPO_ROOT, "data/loom-pg");
    if (!fs.existsSync(localPgDir)) {
      fs.mkdirSync(localPgDir, { recursive: true });
    }
    pool = createMemoryPool(localPgDir);
    label = `local PGlite (${localPgDir})`;
    if (process.env.NODE_ENV !== "test") {
      logger.warn(
        "DATABASE_URL is not set; using local PGlite storage for development.",
      );
    }
  }

  poolInstance = pool;
  readyPromise = runMigrations(pool);
  dbApi = buildDbApi(pool);

  if (process.env.NODE_ENV !== "test") {
    readyPromise
      .then(() => logger.info(`Database ready (${label})`))
      .catch((err) => logger.error("Database migration failed:", err.message));
  }

  return readyPromise;
}

function getDb() {
  if (!dbApi) {
    initDatabase();
  }
  return dbApi;
}

function hasActiveDb() {
  return Boolean(dbApi);
}

async function closeDb() {
  if (readyPromise) {
    await readyPromise.catch(() => {});
  }
  if (poolInstance) {
    const toClose = poolInstance;
    poolInstance = null;
    dbApi = null;
    readyPromise = null;
    await toClose.end();
  }
}

module.exports = {
  initDatabase,
  getDb,
  hasActiveDb,
  closeDb,
  createMemoryPool,
};
