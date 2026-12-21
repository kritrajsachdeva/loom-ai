const { validateEnv } = require("../config/env");
const { initDatabase, closeDb } = require("../db/db");
const { exportLogsToJsonl } = require("../services/export-logs.service");

function main() {
  validateEnv({ strictProviders: false });
  initDatabase();
  try {
    const { outPath, count } = exportLogsToJsonl();
    console.log(`Exported ${count} runs to ${outPath}`);
  } finally {
    closeDb();
  }
}

main();
