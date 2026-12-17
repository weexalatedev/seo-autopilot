// Alerts: one open alert per problem (dedupe_key), resolved automatically when the problem goes away.
// Checked after every report run and at every cron tick.

import type { Env } from './types';
import { exec, many, nowIso, one } from './db';
import { newId } from './ids';
import { getSettings } from './settings';
import { analyticsSummary, pctChange, type SourceStatus } from './analytics';

export type AlertKind = 'traffic_drop' | 'wp_connection' | 'gsc_connection' | 'ga4_connection' | 'stale_approvals' | 'run_failed';

export async function raiseAlert(env: Env, clientId: string, kind: AlertKind, severity: 'info' | 'warning' | 'critical', message: string): Promise<boolean> {
  const r = await env.DB.prepare(
    `INSERT INTO alerts (id, client_id, kind, severity, message, dedupe_key, status, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open', ?7) ON CONFLICT(dedupe_key) DO NOTHING`
  ).bind(newId('alr'), clientId, kind, severity, message.slice(0, 500), `${clientId}:${kind}`, nowIso()).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Resolves the open alert of this kind; its dedupe key is freed so the problem can alert again later. */
export async function resolveAlert(env: Env, clientId: string, kind: AlertKind): Promise<void> {
  await exec(
    env.DB,
    "UPDATE alerts SET status = 'resolved', resolved_at = ?3, dedupe_key = dedupe_key || ':' || id WHERE dedupe_key = ?1 AND client_id = ?2 AND status = 'open'",
    `${clientId}:${kind}`, clientId, nowIso()
  );
}

export async function resolveAlertById(env: Env, id: string): Promise<boolean> {
  const a = await one<{ id: string }>(env.DB, "SELECT id FROM alerts WHERE id = ?1 AND status = 'open'", id);
  if (!a) return false;
  await exec(env.DB, "UPDATE alerts SET status = 'resolved', resolved_at = ?2, dedupe_key = dedupe_key || ':' || id WHERE id = ?1", id, nowIso());
  return true;
}

async function set(env: Env, clientId: string, kind: AlertKind, on: boolean, severity: 'info' | 'warning' | 'critical', message: string) {
  if (on) await raiseAlert(env, clientId, kind, severity, message);
  else await resolveAlert(env, clientId, kind);
}

/** Runs every check for one client. Pass the latest analytics pull when you have it. */
export async function checkAlerts(env: Env, clientId: string, pulled?: { gsc: SourceStatus; ga4: SourceStatus } | null): Promise<void> {
  const s = await getSettings(env, clientId);
  const site = await one<{ health: string }>(env.DB, 'SELECT health FROM sites WHERE client_id = ?1', clientId);

  await set(env, clientId, 'wp_connection', site?.health === 'error', 'critical',
    'WordPress connection check failed. Check the site address, the Editor user and its application password.');

  if (pulled) {
    await set(env, clientId, 'gsc_connection', pulled.gsc.status === 'error', 'warning',
      'Search Console could not be read. Check that the service account still has access to the property.');
    await set(env, clientId, 'ga4_connection', pulled.ga4.status === 'error', 'warning',
      'Google Analytics could not be read. Check the GA4 property id and that the service account is a Viewer.');
  }

  const a = await analyticsSummary(env, clientId);
  const now = a.gsc.latest, prev = a.gsc.previous;
  const drop = now && prev && now !== prev && prev.clicks >= 20 ? -pctChange(now.clicks, prev.clicks) : 0;
  await set(env, clientId, 'traffic_drop', drop >= s.alert_drop_pct, drop >= 50 ? 'critical' : 'warning',
    `Search clicks fell ${drop}% (from ${prev?.clicks ?? 0} to ${now?.clicks ?? 0} over 28 days). Check recent changes and Search Console.`);

  const stale = await one<{ n: number }>(
    env.DB, "SELECT COUNT(*) AS n FROM approvals WHERE client_id = ?1 AND status = 'pending' AND created_at <= ?2",
    clientId, new Date(Date.now() - s.stale_approval_days * 86400_000).toISOString()
  );
  await set(env, clientId, 'stale_approvals', (stale?.n ?? 0) > 0, 'info',
    `${stale?.n ?? 0} change${stale?.n === 1 ? '' : 's'} waiting for approval for more than ${s.stale_approval_days} days.`);

  const lastRun = await one<{ status: string; error: string | null }>(
    env.DB, "SELECT status, error FROM runs WHERE client_id = ?1 AND status IN ('done','failed','paused') ORDER BY created_at DESC LIMIT 1", clientId
  );
  await set(env, clientId, 'run_failed', lastRun?.status === 'failed' || lastRun?.status === 'paused', 'warning',
    `The last run ${lastRun?.status === 'paused' ? 'paused' : 'failed'}: ${(lastRun?.error ?? 'see the run log').slice(0, 200)}`);
}

export async function checkAlertsForAll(env: Env): Promise<void> {
  const clients = await many<{ id: string }>(env.DB, "SELECT id FROM clients WHERE status = 'active'");
  for (const c of clients) await checkAlerts(env, c.id).catch(() => undefined);
}
