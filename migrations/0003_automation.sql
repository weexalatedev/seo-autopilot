-- WeExalate SEO Pilot — D1 schema (0003_automation)
-- Per-client automation modes, SEO plugin choice, schedules and goals, alerts, weekly roundups, change results.
-- Same rules as 0001: idempotent CREATE ... IF NOT EXISTS only, auto-applied by ensureSchema.

CREATE TABLE IF NOT EXISTS client_settings (
  client_id TEXT PRIMARY KEY REFERENCES clients(id),
  meta_mode TEXT NOT NULL DEFAULT 'approve',      -- off|approve|auto   (title + description changes)
  content_mode TEXT NOT NULL DEFAULT 'approve',   -- off|approve|auto   (new blog posts)
  protected_post_ids TEXT NOT NULL DEFAULT '[]',  -- JSON array of WP ids that always wait for approval
  client_can_approve INTEGER NOT NULL DEFAULT 0,  -- 1 = client owners may approve/reject in their portal
  seo_plugin TEXT NOT NULL DEFAULT 'auto',        -- auto|rank_math|aioseo   (which plugin holds titles + descriptions)
  seo_plugin_detected TEXT,                       -- rank_math|aioseo, set by the connection check when seo_plugin = auto
  run_full INTEGER NOT NULL DEFAULT 1,            -- Monday audit + fixes
  run_content INTEGER NOT NULL DEFAULT 1,         -- Wednesday post draft
  run_report INTEGER NOT NULL DEFAULT 1,          -- Friday report + roundup
  roundup_emails TEXT NOT NULL DEFAULT '',        -- comma-separated, emailed only when RESEND_API_KEY is set
  alert_drop_pct INTEGER NOT NULL DEFAULT 30,     -- alert when clicks fall by this % week over week
  stale_approval_days INTEGER NOT NULL DEFAULT 3, -- alert when an approval waits longer than this
  goal_monthly_clicks INTEGER,                    -- Search Console clicks per 28 days
  goal_monthly_sessions INTEGER,                  -- GA4 sessions per 28 days
  goal_monthly_key_events INTEGER,                -- GA4 key events (leads, calls, forms) per 28 days
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  kind TEXT NOT NULL,                             -- traffic_drop|wp_connection|gsc_connection|ga4_connection|stale_approvals|run_failed|goal_met
  severity TEXT NOT NULL DEFAULT 'warning',       -- info|warning|critical
  message TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,                -- one open alert per problem
  status TEXT NOT NULL DEFAULT 'open',            -- open|resolved
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_alerts_client ON alerts(client_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS roundups (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  content TEXT NOT NULL,                          -- JSON roundup (see src/roundup.ts)
  emailed_to TEXT,
  email_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_roundups_client ON roundups(client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS change_impacts (
  approval_id TEXT PRIMARY KEY REFERENCES approvals(id),
  client_id TEXT NOT NULL REFERENCES clients(id),
  page_url TEXT NOT NULL,
  window_days INTEGER NOT NULL,
  clicks_before INTEGER NOT NULL DEFAULT 0,
  clicks_after INTEGER NOT NULL DEFAULT 0,
  impressions_before INTEGER NOT NULL DEFAULT 0,
  impressions_after INTEGER NOT NULL DEFAULT 0,
  position_before REAL NOT NULL DEFAULT 0,
  position_after REAL NOT NULL DEFAULT 0,
  measured_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_impacts_client ON change_impacts(client_id, measured_at DESC);
