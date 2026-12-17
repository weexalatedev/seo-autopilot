-- WeExalate SEO Pilot — D1 schema (0005_seo_suite)
-- SEO audit scores over time, on-page edits, post schedule, client brand-voice editing,
-- one-click skills and the playground, and a small cache for Analytics charts.
-- Same rules as 0001: idempotent CREATE ... IF NOT EXISTS only, auto-applied by ensureSchema.

CREATE TABLE IF NOT EXISTS client_prefs (
  client_id TEXT PRIMARY KEY REFERENCES clients(id),
  onpage_mode TEXT NOT NULL DEFAULT 'approve',    -- off|approve|auto   (on-page edits: headings, alt text, intro, links)
  post_days TEXT NOT NULL DEFAULT 'wed',          -- comma list of mon|wed|fri: days new posts are drafted
  posts_per_run INTEGER NOT NULL DEFAULT 1,       -- posts drafted on each posting day (1 to 3)
  client_voice_locked INTEGER NOT NULL DEFAULT 0, -- 1 = client owners can see but not edit their brand voice
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS seo_scores (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  run_id TEXT,
  scope TEXT NOT NULL,                            -- site|page
  page_id INTEGER,                                -- WordPress id for scope = page
  url TEXT,
  title TEXT,
  wp_type TEXT,                                   -- page|post
  score INTEGER NOT NULL DEFAULT 0,               -- 0 to 100
  technical INTEGER,
  onpage INTEGER,
  content INTEGER,
  performance INTEGER,
  issues_json TEXT NOT NULL DEFAULT '[]',
  stats_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_scores_client ON seo_scores(client_id, scope, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scores_page ON seo_scores(client_id, page_id, created_at DESC);

CREATE TABLE IF NOT EXISTS skill_runs (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id),
  source TEXT NOT NULL DEFAULT 'skill',           -- skill|playground
  skill TEXT NOT NULL,
  prompt TEXT,
  input_json TEXT,
  output_json TEXT,
  status TEXT NOT NULL DEFAULT 'done',            -- done|failed|refused
  cost_paise INTEGER NOT NULL DEFAULT 0,
  approval_id TEXT,
  run_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_skill_runs_client ON skill_runs(client_id, created_at DESC);

CREATE TABLE IF NOT EXISTS analytics_cache (
  client_id TEXT NOT NULL REFERENCES clients(id),
  cache_key TEXT NOT NULL,
  content TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (client_id, cache_key)
);

-- Who changed the brand voice, and which fields. Clients see their own edits and the agency's
-- edits to client fields; the agency-only layer is never named to them.
CREATE TABLE IF NOT EXISTS voice_edits (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  by_label TEXT NOT NULL,
  by_role TEXT NOT NULL,
  fields_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_voice_edits_client ON voice_edits(client_id, created_at);
