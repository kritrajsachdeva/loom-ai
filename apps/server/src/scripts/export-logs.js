const { validateEnv } = require("../config/env");
const { initDatabase, closeDb } = require("../db/db");
const { exportLogsToJsonl } = require("../services/export-logs.service");

async function main() {
  validateEnv({ strictProviders: false });
  await initDatabase();
  try {
    const { outPath, count } = await exportLogsToJsonl();
    console.log(`Exported ${count} runs to ${outPath}`);
  } finally {
    await closeDb();
  }
}

main().catch((err) => {
  console.error("Failed to export logs:", err);
  process.exit(1);
});
