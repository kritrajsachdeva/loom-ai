const fs = require("fs");
const path = require("path");
const { getDb } = require("../db/db");
const { REPO_ROOT } = require("../config/env");

async function exportLogsToJsonl(
  outDir = path.join(REPO_ROOT, "ml/data/raw"),
) {
  const db = getDb();
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const runsRes = await db.query("SELECT * FROM runs ORDER BY created_at ASC");
  const lines = [];

  for (const run of runsRes.rows) {
    const subRes = await db.query(
      "SELECT * FROM subtasks WHERE run_id = $1 ORDER BY created_at ASC, local_id ASC",
      [run.id],
    );
    const subtasks = subRes.rows.map((s) => ({
      ...s,
      depends_on: s.depends_on ? JSON.parse(s.depends_on) : [],
    }));
    const fbRes = await db.query(
      "SELECT * FROM feedback WHERE run_id = $1 ORDER BY created_at ASC",
      [run.id],
    );
    lines.push(
      JSON.stringify({
        run: {
          ...run,
          plan: run.plan_json ? JSON.parse(run.plan_json) : null,
          prompt_versions: run.prompt_versions
            ? JSON.parse(run.prompt_versions)
            : {},
          degraded: Boolean(run.degraded),
        },
        subtasks,
        feedback: fbRes.rows,
      }),
    );
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const outPath = path.join(outDir, `loom-runs-${stamp}.jsonl`);
  fs.writeFileSync(
    outPath,
    lines.length > 0 ? `${lines.join("\n")}\n` : "",
    "utf8",
  );

  return { outPath, count: runsRes.rows.length };
}

module.exports = { exportLogsToJsonl };
