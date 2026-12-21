const fs = require("fs");
const path = require("path");
const { getDb } = require("../db/db");
const { REPO_ROOT } = require("../config/env");

function exportLogsToJsonl(outDir = path.join(REPO_ROOT, "ml/data/raw")) {
  const db = getDb();
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const runs = db.prepare("SELECT * FROM runs ORDER BY created_at ASC").all();
  const subtasksStmt = db.prepare(
    "SELECT * FROM subtasks WHERE run_id = ? ORDER BY rowid ASC",
  );
  const feedbackStmt = db.prepare(
    "SELECT * FROM feedback WHERE run_id = ? ORDER BY created_at ASC",
  );

  const lines = runs.map((run) => {
    const subtasks = subtasksStmt.all(run.id).map((s) => ({
      ...s,
      depends_on: s.depends_on ? JSON.parse(s.depends_on) : [],
    }));
    const feedback = feedbackStmt.all(run.id);
    return JSON.stringify({
      run: {
        ...run,
        plan: run.plan_json ? JSON.parse(run.plan_json) : null,
        prompt_versions: run.prompt_versions
          ? JSON.parse(run.prompt_versions)
          : {},
        degraded: Boolean(run.degraded),
      },
      subtasks,
      feedback,
    });
  });

  const stamp = new Date().toISOString().slice(0, 10);
  const outPath = path.join(outDir, `loom-runs-${stamp}.jsonl`);
  fs.writeFileSync(
    outPath,
    lines.length > 0 ? `${lines.join("\n")}\n` : "",
    "utf8",
  );

  return { outPath, count: runs.length };
}

module.exports = { exportLogsToJsonl };
