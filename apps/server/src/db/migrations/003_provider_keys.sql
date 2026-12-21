-- Encrypted BYOK provider key vault (A2)
CREATE TABLE IF NOT EXISTS provider_keys (
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  account_id TEXT,
  last4 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok',
  last_checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, provider)
);
