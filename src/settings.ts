// Per-client automation settings (table client_settings, one row per client, created on first save).
// A client with no row gets the safe defaults: everything waits for approval.

import type { Env } from './types';
import { exec, one, nowIso } from './db';

export type Mode = 'off' | 'approve' | 'auto';
export type SeoPlugin = 'rank_math' | 'aioseo';
export const MODES: Mode[] = ['off', 'approve', 'auto'];
export const SEO_PLUGINS: (SeoPlugin | 'auto')[] = ['auto', 'rank_math', 'aioseo'];

export interface ClientSettings {
  meta_mode: Mode;
  content_mode: Mode;
  protected_post_ids: number[];
  client_can_approve: boolean;
  seo_plugin: SeoPlugin | 'auto';
  seo_plugin_detected: SeoPlugin | null;
  run_full: boolean;
  run_content: boolean;
  run_report: boolean;
  roundup_emails: string[];
  alert_drop_pct: number;
  stale_approval_days: number;
  goal_monthly_clicks: number | null;
  goal_monthly_sessions: number | null;
  goal_monthly_key_events: number | null;
  /** On-page edits: headings, alt text, opening paragraph, internal links, page title. */
  onpage_mode: Mode;
  /** Days new posts are drafted (Mon and Wed at 09:00 IST, Fri at 17:00 IST). */
  post_days: PostDay[];
  /** Posts drafted on each posting day, 1 to 3. */
  posts_per_run: number;
  /** When true, client owners can see but not edit their brand voice in the portal. */
  client_voice_locked: boolean;
  updated_at: string | null;
}

export type PostDay = 'mon' | 'wed' | 'fri';
export const POST_DAYS: PostDay[] = ['mon', 'wed', 'fri'];

export const DEFAULT_SETTINGS: ClientSettings = {
  meta_mode: 'approve', content_mode: 'approve', protected_post_ids: [], client_can_approve: false,
  seo_plugin: 'auto', seo_plugin_detected: null,
  run_full: true, run_content: true, run_report: true, roundup_emails: [],
  alert_drop_pct: 30, stale_approval_days: 3,
  goal_monthly_clicks: null, goal_monthly_sessions: null, goal_monthly_key_events: null,
  onpage_mode: 'approve', post_days: ['wed'], posts_per_run: 1, client_voice_locked: false, updated_at: null,
};

function parseDays(s: unknown): PostDay[] {
  const v = String(s ?? '').split(',').map((d) => d.trim().toLowerCase()).filter((d): d is PostDay => POST_DAYS.includes(d as PostDay));
  return POST_DAYS.filter((d) => v.includes(d));
}

async function getPrefs(env: Env, clientId: string): Promise<Pick<ClientSettings, 'onpage_mode' | 'post_days' | 'posts_per_run' | 'client_voice_locked'>> {
  const p = await one<any>(env.DB, 'SELECT * FROM client_prefs WHERE client_id = ?1', clientId);
  if (!p) return { onpage_mode: 'approve', post_days: ['wed'], posts_per_run: 1, client_voice_locked: false };
  const n = Number(p.posts_per_run);
  return {
    onpage_mode: MODES.includes(p.onpage_mode) ? p.onpage_mode : 'approve',
    post_days: parseDays(p.post_days),
    posts_per_run: Number.isInteger(n) && n >= 1 && n <= 3 ? n : 1,
    client_voice_locked: p.client_voice_locked === 1,
  };
}

function parseIds(s: unknown): number[] {
  try {
    const v = JSON.parse(String(s ?? '[]'));
    return Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  } catch { return []; }
}

export async function getSettings(env: Env, clientId: string): Promise<ClientSettings> {
  const r = await one<any>(env.DB, 'SELECT * FROM client_settings WHERE client_id = ?1', clientId);
  const prefs = await getPrefs(env, clientId);
  if (!r) return { ...DEFAULT_SETTINGS, protected_post_ids: [], roundup_emails: [], ...prefs };
  return {
    ...prefs,
    meta_mode: MODES.includes(r.meta_mode) ? r.meta_mode : 'approve',
    content_mode: MODES.includes(r.content_mode) ? r.content_mode : 'approve',
    protected_post_ids: parseIds(r.protected_post_ids),
    client_can_approve: r.client_can_approve === 1,
    seo_plugin: SEO_PLUGINS.includes(r.seo_plugin) ? r.seo_plugin : 'auto',
    seo_plugin_detected: r.seo_plugin_detected === 'aioseo' || r.seo_plugin_detected === 'rank_math' ? r.seo_plugin_detected : null,
    run_full: r.run_full === 1, run_content: r.run_content === 1, run_report: r.run_report === 1,
    roundup_emails: String(r.roundup_emails ?? '').split(',').map((e) => e.trim()).filter(Boolean),
    alert_drop_pct: Number(r.alert_drop_pct ?? 30), stale_approval_days: Number(r.stale_approval_days ?? 3),
    goal_monthly_clicks: r.goal_monthly_clicks ?? null, goal_monthly_sessions: r.goal_monthly_sessions ?? null,
    goal_monthly_key_events: r.goal_monthly_key_events ?? null, updated_at: r.updated_at ?? null,
  };
}

/** Which SEO plugin to read and write for this client: the chosen one, else the detected one, else Rank Math. */
export function effectiveSeoPlugin(s: Pick<ClientSettings, 'seo_plugin' | 'seo_plugin_detected'>): SeoPlugin {
  if (s.seo_plugin !== 'auto') return s.seo_plugin;
  return s.seo_plugin_detected ?? 'rank_math';
}

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

/** Validates a partial update. Returns the error text or the cleaned values. */
export function validateSettings(b: Record<string, unknown>): { error: string } | { values: Partial<ClientSettings> } {
  const v: Partial<ClientSettings> = {};
  const mode = (k: 'meta_mode' | 'content_mode') => {
    if (b[k] === undefined) return null;
    if (!MODES.includes(b[k] as Mode)) return `${k} must be off, approve or auto`;
    v[k] = b[k] as Mode;
    return null;
  };
  const e1 = mode('meta_mode') ?? mode('content_mode') ?? (() => {
    if (b.onpage_mode === undefined) return null;
    if (!MODES.includes(b.onpage_mode as Mode)) return 'onpage_mode must be off, approve or auto';
    v.onpage_mode = b.onpage_mode as Mode;
    return null;
  })();
  if (e1) return { error: e1 };
  if (b.protected_post_ids !== undefined) {
    if (!Array.isArray(b.protected_post_ids) || b.protected_post_ids.some((n) => !Number.isInteger(n) || (n as number) <= 0)) {
      return { error: 'protected_post_ids must be a list of WordPress post or page ids' };
    }
    v.protected_post_ids = [...new Set(b.protected_post_ids as number[])].slice(0, 500);
  }
  if (b.seo_plugin !== undefined) {
    if (!SEO_PLUGINS.includes(b.seo_plugin as SeoPlugin)) return { error: 'seo_plugin must be auto, rank_math or aioseo' };
    v.seo_plugin = b.seo_plugin as SeoPlugin | 'auto';
  }
  if (b.post_days !== undefined) {
    const list = Array.isArray(b.post_days) ? b.post_days : String(b.post_days).split(',');
    const clean = list.map((d) => String(d).trim().toLowerCase()).filter(Boolean);
    const bad = clean.find((d) => !POST_DAYS.includes(d as PostDay));
    if (bad) return { error: `post_days can only hold mon, wed and fri (got ${bad})` };
    v.post_days = POST_DAYS.filter((d) => clean.includes(d));
  }
  if (b.posts_per_run !== undefined) {
    const n = Number(b.posts_per_run);
    if (!Number.isInteger(n) || n < 1 || n > 3) return { error: 'posts_per_run must be 1, 2 or 3' };
    v.posts_per_run = n;
  }
  for (const k of ['client_can_approve', 'run_full', 'run_content', 'run_report', 'client_voice_locked'] as const) {
    if (b[k] === undefined) continue;
    if (typeof b[k] !== 'boolean') return { error: `${k} must be true or false` };
    v[k] = b[k] as boolean;
  }
  if (b.roundup_emails !== undefined) {
    const list = Array.isArray(b.roundup_emails) ? b.roundup_emails : String(b.roundup_emails).split(',');
    const clean = list.map((e) => String(e).trim().toLowerCase()).filter(Boolean);
    if (clean.length > 10) return { error: 'at most 10 roundup emails' };
    const bad = clean.find((e) => !EMAIL.test(e));
    if (bad) return { error: `not an email address: ${bad}` };
    v.roundup_emails = clean;
  }
  const int = (k: keyof ClientSettings, min: number, max: number, nullable: boolean) => {
    if (b[k] === undefined) return null;
    if (b[k] === null && nullable) { (v as any)[k] = null; return null; }
    const n = Number(b[k]);
    if (!Number.isInteger(n) || n < min || n > max) return `${k} must be a whole number from ${min} to ${max}`;
    (v as any)[k] = n;
    return null;
  };
  const e2 = int('alert_drop_pct', 5, 95, false) ?? int('stale_approval_days', 1, 30, false)
    ?? int('goal_monthly_clicks', 1, 10_000_000, true) ?? int('goal_monthly_sessions', 1, 10_000_000, true)
    ?? int('goal_monthly_key_events', 1, 1_000_000, true);
  if (e2) return { error: e2 };
  return { values: v };
}

export async function saveSettings(env: Env, clientId: string, patch: Partial<ClientSettings>): Promise<ClientSettings> {
  const cur = await getSettings(env, clientId);
  const n = { ...cur, ...patch };
  await exec(
    env.DB,
    `INSERT INTO client_settings (client_id, meta_mode, content_mode, protected_post_ids, client_can_approve, seo_plugin, seo_plugin_detected,
        run_full, run_content, run_report, roundup_emails, alert_drop_pct, stale_approval_days,
        goal_monthly_clicks, goal_monthly_sessions, goal_monthly_key_events, updated_at)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)
     ON CONFLICT(client_id) DO UPDATE SET meta_mode=excluded.meta_mode, content_mode=excluded.content_mode,
        protected_post_ids=excluded.protected_post_ids, client_can_approve=excluded.client_can_approve,
        seo_plugin=excluded.seo_plugin, seo_plugin_detected=excluded.seo_plugin_detected,
        run_full=excluded.run_full, run_content=excluded.run_content, run_report=excluded.run_report,
        roundup_emails=excluded.roundup_emails, alert_drop_pct=excluded.alert_drop_pct, stale_approval_days=excluded.stale_approval_days,
        goal_monthly_clicks=excluded.goal_monthly_clicks, goal_monthly_sessions=excluded.goal_monthly_sessions,
        goal_monthly_key_events=excluded.goal_monthly_key_events, updated_at=excluded.updated_at`,
    clientId, n.meta_mode, n.content_mode, JSON.stringify(n.protected_post_ids), n.client_can_approve ? 1 : 0,
    n.seo_plugin, n.seo_plugin_detected, n.run_full ? 1 : 0, n.run_content ? 1 : 0, n.run_report ? 1 : 0,
    n.roundup_emails.join(','), n.alert_drop_pct, n.stale_approval_days,
    n.goal_monthly_clicks, n.goal_monthly_sessions, n.goal_monthly_key_events, nowIso()
  );
  await exec(
    env.DB,
    `INSERT INTO client_prefs (client_id, onpage_mode, post_days, posts_per_run, client_voice_locked, updated_at)
     VALUES (?1,?2,?3,?4,?5,?6)
     ON CONFLICT(client_id) DO UPDATE SET onpage_mode=excluded.onpage_mode, post_days=excluded.post_days,
        posts_per_run=excluded.posts_per_run, client_voice_locked=excluded.client_voice_locked, updated_at=excluded.updated_at`,
    clientId, n.onpage_mode, n.post_days.join(','), n.posts_per_run, n.client_voice_locked ? 1 : 0, nowIso()
  );
  return getSettings(env, clientId);
}
