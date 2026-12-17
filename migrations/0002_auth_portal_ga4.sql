-- WeExalate SEO Pilot — D1 schema (0002_auth_portal_ga4)
-- Team and client logins, sessions, login rate limiting, and GA4 snapshots.
-- Same rules as 0001: idempotent CREATE ... IF NOT EXISTS only, auto-applied by ensureSchema.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,                     -- stored lower-case
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL,                             -- agency_admin|agency_editor|client_owner|client_viewer
  client_id TEXT REFERENCES clients(id),          -- required for client_* roles, NULL for agency roles
  password_hash TEXT NOT NULL,                    -- "pbkdf2$<iterations>$<b64 salt>$<b64 hash>"
  status TEXT NOT NULL DEFAULT 'active',          -- active|disabled
  must_change_password INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_users_client ON users(client_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                            -- SHA-256 hex of the session token (the token itself is never stored)
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,                           -- "<email>|<ip>"
  count INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ga4_snapshots (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  kind TEXT NOT NULL,                             -- baseline|weekly
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  sessions INTEGER NOT NULL DEFAULT 0,
  users INTEGER NOT NULL DEFAULT 0,
  organic_sessions INTEGER NOT NULL DEFAULT 0,
  key_events INTEGER NOT NULL DEFAULT 0,
  engagement_rate REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ga4_client ON ga4_snapshots(client_id, kind, period_end DESC);
