// WeExalate SEO Pilot — shared types
// Env = Worker bindings (cloudflare.config.ts) + Secrets (set via cf deploy --secrets-file / wrangler secret)

export interface Env {
  DB: D1Database;
  JOBS: Queue<JobMessage>;
  REPORTS: R2Bucket;
  SITE_LOCK: DurableObjectNamespace;
  // Secrets (production) / plain vars (local dev only)
  ANTHROPIC_API_KEY?: string;
  CLINE_API_KEY?: string;
  CLINE_BASE_URL?: string;
  CLINE_MODEL?: string;
  ENCRYPTION_KEY?: string; // base64 or raw string; hashed to a 256-bit AES-GCM key
  ADMIN_TOKEN?: string;
  USD_INR?: string; // default 88
  AI_MOCK?: string; // "1" → deterministic mock provider (no keys needed; used in local dev/tests)
  DEMO_MODE?: string; // "1" → WordPress connector returns fixtures instead of hitting a real site
  RAZORPAY_WEBHOOK_SECRET?: string;
  GSC_SERVICE_ACCOUNT_JSON?: string; // full service-account key JSON (share access, not passwords)
  APP_BASE_URL?: string;
  BILLING_REQUIRED?: string; // "1" → runs need an active Razorpay subscription. Default off (free).
  PAGESPEED_API_KEY?: string; // optional: Google PageSpeed key for the speed check (works without one at low volume)
  RESEND_API_KEY?: string; // optional: emails the weekly roundup. Without it, roundups stay in the app.
  ROUNDUP_FROM_EMAIL?: string; // sender for roundup emails, e.g. "SEO Pilot <reports@yourdomain.com>"
}


/** Per-call AI telemetry attached to agent results and step rows. */
export interface AiInfo {
  model?: string;
  tokensIn?: number;
  tokensOut?: number;
  costPaise?: number;
}



export type Plan = 'audit' | 'starter' | 'growth' | 'scale';
export type RunType = 'full' | 'content' | 'report' | 'audit';
export type AgentName = 'auditor' | 'strategist' | 'meta' | 'onpage' | 'content' | 'reporter' | 'publisher';
export type RunStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed';
export type ApprovalKind = 'meta' | 'content' | 'onpage';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'published' | 'failed' | 'reverted';

/** A single message on the agent queue. Every agent step is its own message —
 * never one long request (Workers CPU limits would kill it). */
export interface JobMessage {
  kind: 'run.start' | 'audit' | 'strategist' | 'meta' | 'onpage' | 'content' | 'report';
  runId: string;
  clientId: string;
  siteId: string;
  attempt?: number; // in-step retry counter (max 1 retry, then fail + alert)
  payload?: Record<string, unknown>;
}

export interface ClientRow {
  id: string;
  name: string;
  slug: string;
  plan: Plan;
  status: 'active' | 'paused' | 'cancelled';
  monthly_fee: number; // ₹ / month
  ai_cap_monthly: number; // ₹ / month — hard cap, run pauses when hit
  ai_cap_daily: number; // ₹ / day
  kill_switch: number; // 1 = all runs stopped
  contact_name: string | null;
  contact_email: string | null;
  created_at: string;
}

export interface SiteRow {
  id: string;
  client_id: string;
  wp_url: string;
  wp_username: string;
  wp_app_password_enc: string | null; // AES-GCM: base64(iv).base64(ct)
  gsc_property_id: string | null;
  ga4_property_id: string | null;
  rank_math: number;
  health: 'setup' | 'ok' | 'error';
  last_wp_ok_at: string | null;
  created_at: string;
}

export interface VoiceCard {
  id: string;
  client_id: string;
  version: number;
  active: number;
  content: VoiceCardContent;
  created_by: string;
  created_at: string;
}

export interface VoiceCardContent {
  business: string;
  services: string[];
  cities: string[];
  audience: string;
  not_audience: string;
  tone: string;
  banned_words: string[];
  competitors_never_mention: string[];
  claims_never_invent: string[];
  proof: string[];
  good_examples: string[];
  bad_examples: string[];
  real_questions: string[];
  /** Standing instructions from the agency for this client, added to every AI call (tone, wording, do and don't). */
  global_prompt?: string;
  /** The client's own standing instructions, written in their portal. The agency's global prompt outranks it. */
  client_prompt?: string;
  /** Words and phrases the client wants used. */
  words_to_use?: string[];
}

export interface RunRow {
  id: string;
  client_id: string;
  site_id: string;
  type: RunType;
  status: RunStatus;
  triggered_by: 'cron' | 'manual' | 'webhook';
  error: string | null;
  cost_paise: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface RunStepRow {
  id: string;
  run_id: string;
  agent: AgentName;
  status: 'started' | 'done' | 'failed' | 'skipped';
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  cost_paise: number;
  detail: string | null;
  created_at: string;
}

export interface AgentLogRow {
  id: string;
  client_id: string;
  run_id: string | null;
  agent: AgentName | 'you';
  action: string;
  before_val: string | null;
  after_val: string | null;
  cost_paise: number;
  status: 'done' | 'awaiting_approval' | 'approved' | 'rejected' | 'failed' | 'paused' | 'alert';
  created_at: string;
}

export interface ApprovalRow {
  id: string;
  client_id: string;
  site_id: string;
  run_id: string | null;
  kind: ApprovalKind;
  post_id: number | null; // WP post/page id this change targets (null for new draft posts until created)
  post_title: string;
  before_json: string | null;
  after_json: string;
  status: ApprovalStatus;
  edits_json: string | null;
  approved_by: string | null;
  approved_at: string | null;
  published_at: string | null;
  reject_reason: string | null;
  created_at: string;
}

export interface GscSnapshotRow {
  id: string;
  client_id: string;
  site_id: string;
  kind: 'baseline' | 'weekly';
  period_start: string;
  period_end: string;
  clicks: number;
  impressions: number;
  ctr: number;
  avg_position: number;
  indexed_pages: number | null;
  created_at: string;
}

export interface ArtifactRow {
  id: string;
  client_id: string;
  run_id: string | null;
  type: 'keyword_map' | 'content_calendar' | 'audit' | 'report';
  title: string;
  content: string; // JSON or markdown
  created_at: string;
}

export interface AiSpendRow {
  id: string;
  client_id: string;
  run_id: string | null;
  date: string; // YYYY-MM-DD (IST)
  provider: string;
  model: string;
  task: string;
  tokens_in: number;
  tokens_out: number;
  cost_paise: number;
  created_at: string;
}

export interface SubscriptionRow {
  id: string;
  client_id: string;
  razorpay_subscription_id: string;
  razorpay_plan_id: string;
  status: string;
  next_charge_at: string | null;
  created_at: string;
}

export interface InvoiceRow {
  id: string;
  client_id: string;
  razorpay_payment_id: string;
  amount: number;
  status: string;
  period: string | null;
  created_at: string;
}
