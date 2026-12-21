-- Accounts & per-user ownership (A1b). Existing pre-launch anonymous rows are dropped.
TRUNCATE TABLE feedback, subtasks, runs, messages, conversations, provider_quotas;

CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY,
  display_name TEXT,
  exclude_training_providers BOOLEAN NOT NULL DEFAULT FALSE,
  allow_training_export BOOLEAN NOT NULL DEFAULT FALSE,
  onboarding_done BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

DROP INDEX IF EXISTS idx_conversations_session;
ALTER TABLE conversations DROP COLUMN IF EXISTS session_id;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS user_id TEXT NOT NULL;
CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id);

ALTER TABLE provider_quotas ADD COLUMN IF NOT EXISTS user_id TEXT NOT NULL;
ALTER TABLE provider_quotas DROP CONSTRAINT IF EXISTS provider_quotas_pkey;
ALTER TABLE provider_quotas ADD PRIMARY KEY (user_id, provider);
