-- WeExalate SEO Pilot — D1 schema (0004_access_requests)
-- Public "request access" form on the landing page. The agency reviews requests in the app.
-- Same rules as 0001: idempotent CREATE ... IF NOT EXISTS only, auto-applied by ensureSchema.

CREATE TABLE IF NOT EXISTS access_requests (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,                            -- stored lower-case
  company TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',               -- SHA-256 of the sender IP, only for rate limiting
  status TEXT NOT NULL DEFAULT 'new',             -- new|contacted|accepted|declined
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_access_requests_created ON access_requests(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_access_requests_ip ON access_requests(ip_hash, created_at DESC);
