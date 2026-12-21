const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const { validateEnv } = require("../config/env");
const { logger } = require("../utils/logger");

let dbInstance = null;

/**
 * Initializes the SQLite database connection and applies schema.sql idempotently.
 * @param {string} [customPath] - Optional override path (useful for unit tests).
 * @returns {import('better-sqlite3').Database}
 */
function initDatabase(customPath) {
  const dbPath = customPath || validateEnv().DATABASE_PATH;

  if (dbPath !== ":memory:") {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  const schemaSql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  db.exec(schemaSql);

  const msgColumns = db
    .prepare("PRAGMA table_info(messages)")
    .all()
    .map((c) => c.name);
  if (!msgColumns.includes("attachments_json")) {
    db.exec("ALTER TABLE messages ADD COLUMN attachments_json TEXT");
  }
  const convColumns = db
    .prepare("PRAGMA table_info(conversations)")
    .all()
    .map((c) => c.name);
  if (!convColumns.includes("pinned")) {
    db.exec("ALTER TABLE conversations ADD COLUMN pinned INTEGER DEFAULT 0");
  }

  dbInstance = db;
  if (process.env.NODE_ENV !== "test") {
    logger.info(`SQLite database ready at ${dbPath}`);
  }
  return dbInstance;
}

function getDb() {
  if (!dbInstance) {
    return initDatabase();
  }
  return dbInstance;
}

function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

module.exports = {
  initDatabase,
  getDb,
  closeDb,
};
