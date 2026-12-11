-- WeExalate SEO Pilot — D1 schema (0001_init)
-- Canonical DDL. src/schema.ts embeds this exact text (test-enforced) and
-- auto-applies it with CREATE TABLE IF NOT EXISTS, so local dev and prod stay in sync.
-- All money columns are integer PAISE (INR 1 = 100p). All timestamps are ISO-8601 UTC strings.

CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'growth',            -- audit|starter|growth|scale
  status TEXT NOT NULL DEFAULT 'active',          -- active|paused|cancelled
  monthly_fee INTEGER NOT NULL DEFAULT 1499900,   -- paise (INR 14,999 Growth)
  ai_cap_monthly INTEGER NOT NULL DEFAULT 180000, -- paise (Growth default INR 1,800/mo)
  ai_cap_daily INTEGER NOT NULL DEFAULT 12000,    -- paise (INR 120/day)
  kill_switch INTEGER NOT NULL DEFAULT 0,
  contact_name TEXT,
  contact_email TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  wp_url TEXT NOT NULL,
  wp_username TEXT NOT NULL,
  wp_app_password_enc TEXT,                       -- AES-GCM "b64(iv).b64(ct)", never logged, never shown
  gsc_property_id TEXT,
  ga4_property_id TEXT,
  rank_math INTEGER NOT NULL DEFAULT 1,
  health TEXT NOT NULL DEFAULT 'setup',           -- setup|ok|error
  last_wp_ok_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sites_client ON sites(client_id);

CREATE TABLE IF NOT EXISTS voice_cards (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  version INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  content TEXT NOT NULL,                          -- JSON VoiceCardContent
  created_by TEXT NOT NULL DEFAULT 'agency',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_voice_client ON voice_cards(client_id, version);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  type TEXT NOT NULL,                             -- full|content|report
  status TEXT NOT NULL DEFAULT 'queued',          -- queued|running|paused|done|failed
  triggered_by TEXT NOT NULL DEFAULT 'manual',    -- cron|manual|webhook
  error TEXT,
  cost_paise INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_client ON runs(client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS run_steps (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id),
  agent TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'started',         -- started|done|failed|skipped
  model TEXT,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_paise INTEGER NOT NULL DEFAULT 0,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_steps_run ON run_steps(run_id, created_at);

CREATE TABLE IF NOT EXISTS agent_logs (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  run_id TEXT,
  agent TEXT NOT NULL,                            -- auditor|strategist|meta|content|reporter|publisher|you
  action TEXT NOT NULL,
  before_val TEXT,
  after_val TEXT,
  cost_paise INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'done',            -- done|awaiting_approval|approved|rejected|failed|paused|alert
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_logs_client ON agent_logs(client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  run_id TEXT,
  kind TEXT NOT NULL,                             -- meta|content
  post_id INTEGER,
  post_title TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',         -- pending|approved|rejected|published|failed
  edits_json TEXT,
  approved_by TEXT,
  approved_at TEXT,
  published_at TEXT,
  reject_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_approvals_client ON approvals(client_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS gsc_snapshots (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  kind TEXT NOT NULL,                             -- baseline|weekly
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  ctr REAL NOT NULL DEFAULT 0,
  avg_position REAL NOT NULL DEFAULT 0,
  indexed_pages INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_gsc_client ON gsc_snapshots(client_id, kind, period_end DESC);

CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  run_id TEXT,
  type TEXT NOT NULL,                             -- keyword_map|content_calendar|audit|report
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_artifacts_client ON artifacts(client_id, type, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_spend (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  run_id TEXT,
  date TEXT NOT NULL,                             -- YYYY-MM-DD (IST)
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  task TEXT NOT NULL,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_paise INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_spend_client ON ai_spend(client_id, date);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  razorpay_subscription_id TEXT NOT NULL UNIQUE,
  razorpay_plan_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'created',
  next_charge_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  razorpay_payment_id TEXT NOT NULL,
  amount INTEGER NOT NULL,                        -- paise
  status TEXT NOT NULL DEFAULT 'captured',
  period TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_invoices_client ON invoices(client_id, created_at DESC);
