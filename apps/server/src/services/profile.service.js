const { getDb } = require("../db/db");

function serializeProfile(row) {
  if (!row) return null;
  return {
    userId: row.user_id,
    displayName: row.display_name || "",
    excludeTrainingProviders: Boolean(row.exclude_training_providers),
    allowTrainingExport: Boolean(row.allow_training_export),
    onboardingDone: Boolean(row.onboarding_done),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function ensureProfile(userId, displayName = null) {
  const db = getDb();
  const now = new Date().toISOString();
  await db.query(
    `INSERT INTO profiles (user_id, display_name, exclude_training_providers, allow_training_export, onboarding_done, created_at, updated_at)
     VALUES ($1, $2, FALSE, FALSE, FALSE, $3, $4)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, displayName ? String(displayName).trim().slice(0, 80) : null, now, now],
  );
}

async function getProfile(userId) {
  const db = getDb();
  const res = await db.query(
    "SELECT * FROM profiles WHERE user_id = $1",
    [userId],
  );
  return serializeProfile(res.rows[0]);
}

async function updateProfile(
  userId,
  { displayName, excludeTrainingProviders, allowTrainingExport, onboardingDone },
) {
  await ensureProfile(userId);
  const existing = await getProfile(userId);
  const now = new Date().toISOString();

  const nextName =
    displayName !== undefined
      ? String(displayName).trim().slice(0, 80)
      : existing.displayName;
  const nextExclude =
    excludeTrainingProviders !== undefined
      ? Boolean(excludeTrainingProviders)
      : existing.excludeTrainingProviders;
  const nextExport =
    allowTrainingExport !== undefined
      ? Boolean(allowTrainingExport)
      : existing.allowTrainingExport;
  const nextOnboarding =
    onboardingDone !== undefined
      ? Boolean(onboardingDone)
      : existing.onboardingDone;

  const db = getDb();
  const res = await db.query(
    `UPDATE profiles
     SET display_name = $1,
         exclude_training_providers = $2,
         allow_training_export = $3,
         onboarding_done = $4,
         updated_at = $5
     WHERE user_id = $6
     RETURNING *`,
    [nextName, nextExclude, nextExport, nextOnboarding, now, userId],
  );
  return serializeProfile(res.rows[0]);
}

module.exports = {
  ensureProfile,
  getProfile,
  updateProfile,
};
