// Weekly roundup per client: what was changed, what waits, how traffic moved, progress on goals.
// Saved every Friday. Emailed only when RESEND_API_KEY + ROUNDUP_FROM_EMAIL are set on the
// deployment AND the client has roundup_emails filled in; otherwise it lives in the app and portal.

import type { Env } from './types';
import { many, one } from './db';
import { newId } from './ids';
import { getSettings, type ClientSettings } from './settings';
import { analyticsSummary, pctChange } from './analytics';

export interface Goal { metric: 'clicks' | 'sessions' | 'key_events'; label: string; target: number; current: number | null; pct: number | null }

export interface Roundup {
  client: string;
  period: { start: string; end: string };
  changes: { applied: number; auto_applied: number; undone: number; rejected: number; posts_published: number };
  waiting: { approvals: number; oldest_days: number | null };
  traffic: {
    clicks: { now: number; prev: number; change_pct: number } | null;
    sessions: { now: number; prev: number; change_pct: number } | null;
    key_events: { now: number; prev: number; change_pct: number } | null;
  };
  goals: Goal[];
  alerts: { kind: string; severity: string; message: string }[];
  highlights: string[];
}

export function goalsFor(s: ClientSettings, gscLatest: any, ga4Latest: any): Goal[] {
  const g: Goal[] = [];
  const add = (metric: Goal['metric'], label: string, target: number | null, current: number | null) => {
    if (!target) return;
    g.push({ metric, label, target, current, pct: current == null ? null : Math.min(999, Math.round((current / target) * 100)) });
  };
  add('clicks', 'Search clicks (28 days)', s.goal_monthly_clicks, gscLatest?.clicks ?? null);
  add('sessions', 'Website visits (28 days)', s.goal_monthly_sessions, ga4Latest?.sessions ?? null);
  add('key_events', 'Leads and key actions (28 days)', s.goal_monthly_key_events, ga4Latest?.key_events ?? null);
  return g;
}

export async function buildRoundup(env: Env, clientId: string, now = new Date()): Promise<Roundup> {
  const end = now.toISOString();
  const start = new Date(now.getTime() - 7 * 86400_000).toISOString();
  const client = await one<{ name: string }>(env.DB, 'SELECT name FROM clients WHERE id = ?1', clientId);
  const s = await getSettings(env, clientId);

  const counts = await many<{ status: string; kind: string; approved_by: string | null; n: number }>(
    env.DB,
    `SELECT status, kind, approved_by, COUNT(*) AS n FROM approvals
      WHERE client_id = ?1 AND COALESCE(published_at, approved_at, created_at) >= ?2
      GROUP BY status, kind, approved_by`,
    clientId, start
  );
  const sum = (f: (r: (typeof counts)[number]) => boolean) => counts.filter(f).reduce((a, r) => a + r.n, 0);
  const changes = {
    applied: sum((r) => r.status === 'published'),
    auto_applied: sum((r) => r.status === 'published' && r.approved_by === 'auto-apply'),
    undone: sum((r) => r.status === 'reverted'),
    rejected: sum((r) => r.status === 'rejected'),
    posts_published: sum((r) => r.status === 'published' && r.kind === 'content'),
  };

  const wait = await one<{ n: number; oldest: string | null }>(
    env.DB, "SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM approvals WHERE client_id = ?1 AND status = 'pending'", clientId
  );
  const waiting = {
    approvals: wait?.n ?? 0,
    oldest_days: wait?.oldest ? Math.floor((now.getTime() - new Date(wait.oldest).getTime()) / 86400_000) : null,
  };

  const a = await analyticsSummary(env, clientId);
  const pair = (latest: any, prev: any, key: string) =>
    latest && prev && latest !== prev ? { now: latest[key] ?? 0, prev: prev[key] ?? 0, change_pct: pctChange(latest[key] ?? 0, prev[key] ?? 0) } : null;
  const traffic = {
    clicks: pair(a.gsc.latest, a.gsc.previous, 'clicks'),
    sessions: pair(a.ga4.latest, a.ga4.previous, 'sessions'),
    key_events: pair(a.ga4.latest, a.ga4.previous, 'key_events'),
  };
  const goals = goalsFor(s, a.gsc.latest, a.ga4.latest);
  const alerts = await many<{ kind: string; severity: string; message: string }>(
    env.DB, "SELECT kind, severity, message FROM alerts WHERE client_id = ?1 AND status = 'open' ORDER BY created_at DESC LIMIT 10", clientId
  );

  const highlights: string[] = [];
  if (changes.applied) highlights.push(`${changes.applied} improvement${changes.applied === 1 ? '' : 's'} went live this week${changes.auto_applied ? ` (${changes.auto_applied} applied automatically)` : ''}.`);
  if (changes.posts_published) highlights.push(`${changes.posts_published} new post${changes.posts_published === 1 ? '' : 's'} published.`);
  if (traffic.clicks) highlights.push(`Search clicks ${traffic.clicks.change_pct >= 0 ? 'up' : 'down'} ${Math.abs(traffic.clicks.change_pct)}% to ${traffic.clicks.now} over 28 days.`);
  if (traffic.key_events) highlights.push(`Leads and key actions ${traffic.key_events.change_pct >= 0 ? 'up' : 'down'} ${Math.abs(traffic.key_events.change_pct)}% to ${traffic.key_events.now}.`);
  for (const g of goals) if (g.pct != null) highlights.push(`${g.label}: ${g.current} of ${g.target} (${g.pct}%).`);
  if (waiting.approvals) highlights.push(`${waiting.approvals} change${waiting.approvals === 1 ? '' : 's'} waiting for approval.`);
  if (!highlights.length) highlights.push('A quiet week: nothing changed and nothing needs you.');

  return { client: client?.name ?? clientId, period: { start: start.slice(0, 10), end: end.slice(0, 10) }, changes, waiting, traffic, goals, alerts, highlights };
}

export function roundupText(r: Roundup): string {
  const lines = [`Weekly SEO roundup for ${r.client}`, `${r.period.start} to ${r.period.end}`, '', ...r.highlights.map((h) => `• ${h}`)];
  if (r.alerts.length) lines.push('', 'Needs attention:', ...r.alerts.map((a) => `• ${a.message}`));
  return lines.join('\n');
}

const emailOk = (e: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(e);

async function emailRoundup(env: Env, to: string[], r: Roundup): Promise<void> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.ROUNDUP_FROM_EMAIL, to, subject: `Weekly SEO roundup: ${r.client}`, text: roundupText(r) }),
  });
  if (!res.ok) throw new Error(`email failed: ${res.status}`);
}

/** Builds and saves this week's roundup, then emails it when email is set up for the deployment and client. */
export async function generateRoundup(env: Env, clientId: string): Promise<{ id: string; emailed: string[]; email_error: string | null }> {
  const r = await buildRoundup(env, clientId);
  const s = await getSettings(env, clientId);
  const to = s.roundup_emails.filter(emailOk).slice(0, 10);
  let emailed: string[] = [];
  let emailError: string | null = null;
  if (to.length && env.RESEND_API_KEY && env.ROUNDUP_FROM_EMAIL) {
    try { await emailRoundup(env, to, r); emailed = to; } catch (e) { emailError = String(e).slice(0, 200); }
  }
  const id = newId('rnd');
  await env.DB.prepare(
    'INSERT INTO roundups (id, client_id, period_start, period_end, content, emailed_to, email_error, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)'
  ).bind(id, clientId, r.period.start, r.period.end, JSON.stringify(r), emailed.join(', ') || null, emailError, new Date().toISOString()).run();
  return { id, emailed, email_error: emailError };
}
