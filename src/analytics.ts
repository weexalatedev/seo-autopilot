// Pulls 28-day Search Console and GA4 totals for one client and stores them.
// The first successful pull for a source becomes its baseline; later pulls are weekly rows
// (one per period_end, so a re-run on the same day replaces that day's row).

import type { Env } from './types';
import { exec, insert, many, nowIso, one } from './db';
import { newId } from './ids';
import { fetchGsc28, googleConfigured } from './gsc';
import { fetchGa4_28 } from './ga4';

export type SourceStatus =
  | { status: 'saved'; kind: 'baseline' | 'weekly' }
  | { status: 'not_connected' }   // no property id on the site
  | { status: 'not_configured' }  // no Google service-account key on the deployment
  | { status: 'error'; error: string };

interface SiteRow { id: string; gsc_property_id: string | null; ga4_property_id: string | null }

const today = () => new Date().toISOString().slice(0, 10);
const startFor = (end: string) => new Date(new Date(end).getTime() - 27 * 86400_000).toISOString().slice(0, 10);

async function kindFor(env: Env, table: 'gsc_snapshots' | 'ga4_snapshots', clientId: string): Promise<'baseline' | 'weekly'> {
  const b = await one(env.DB, `SELECT id FROM ${table} WHERE client_id = ?1 AND kind = 'baseline' LIMIT 1`, clientId);
  return b ? 'weekly' : 'baseline';
}

export async function refreshAnalytics(env: Env, clientId: string): Promise<{ gsc: SourceStatus; ga4: SourceStatus }> {
  const site = await one<SiteRow>(env.DB, 'SELECT id, gsc_property_id, ga4_property_id FROM sites WHERE client_id = ?1', clientId);
  const none = { status: 'not_connected' } as const;
  if (!site) return { gsc: none, ga4: none };
  const configured = googleConfigured(env);
  const end = today();

  let gsc: SourceStatus = none;
  if (site.gsc_property_id) {
    if (!configured) gsc = { status: 'not_configured' };
    else {
      try {
        const t = await fetchGsc28(env, site.gsc_property_id, end);
        if (!t) gsc = { status: 'not_configured' };
        else {
          const kind = await kindFor(env, 'gsc_snapshots', clientId);
          await exec(env.DB, "DELETE FROM gsc_snapshots WHERE client_id = ?1 AND kind = 'weekly' AND period_end = ?2", clientId, end);
          await insert(env.DB, 'gsc_snapshots', {
            id: newId('gsc'), client_id: clientId, site_id: site.id, kind, period_start: startFor(end), period_end: end,
            clicks: t.clicks, impressions: t.impressions, ctr: t.ctr, avg_position: t.avg_position, indexed_pages: null, created_at: nowIso(),
          });
          gsc = { status: 'saved', kind };
        }
      } catch (e) {
        gsc = { status: 'error', error: String(e).slice(0, 300) };
      }
    }
  }

  let ga4: SourceStatus = none;
  if (site.ga4_property_id) {
    if (!configured) ga4 = { status: 'not_configured' };
    else {
      try {
        const t = await fetchGa4_28(env, site.ga4_property_id, end);
        if (!t) ga4 = { status: 'not_configured' };
        else {
          const kind = await kindFor(env, 'ga4_snapshots', clientId);
          await exec(env.DB, "DELETE FROM ga4_snapshots WHERE client_id = ?1 AND kind = 'weekly' AND period_end = ?2", clientId, end);
          await insert(env.DB, 'ga4_snapshots', {
            id: newId('ga4'), client_id: clientId, site_id: site.id, kind, period_start: startFor(end), period_end: end,
            sessions: t.sessions, users: t.users, organic_sessions: t.organic_sessions, key_events: t.key_events,
            engagement_rate: t.engagement_rate, created_at: nowIso(),
          });
          ga4 = { status: 'saved', kind };
        }
      } catch (e) {
        ga4 = { status: 'error', error: String(e).slice(0, 300) };
      }
    }
  }
  return { gsc, ga4 };
}

export interface AnalyticsSummary {
  gsc: { baseline: any | null; latest: any | null; previous: any | null; series: any[] };
  ga4: { baseline: any | null; latest: any | null; previous: any | null; series: any[] };
}

/** Baseline, latest, the one before it, and up to 26 weekly points for charts. */
export async function analyticsSummary(env: Env, clientId: string): Promise<AnalyticsSummary> {
  const pick = async (table: 'gsc_snapshots' | 'ga4_snapshots') => {
    const baseline = await one<any>(env.DB, `SELECT * FROM ${table} WHERE client_id = ?1 AND kind = 'baseline' ORDER BY period_end DESC LIMIT 1`, clientId);
    const weekly = await many<any>(env.DB, `SELECT * FROM ${table} WHERE client_id = ?1 AND kind = 'weekly' ORDER BY period_end DESC LIMIT 26`, clientId);
    return { baseline, latest: weekly[0] ?? baseline, previous: weekly[1] ?? (weekly[0] ? baseline : null), series: weekly.slice().reverse() };
  };
  return { gsc: await pick('gsc_snapshots'), ga4: await pick('ga4_snapshots') };
}

export function pctChange(now: number, prior: number): number {
  if (!prior) return now ? 100 : 0;
  return Math.round(((now - prior) / prior) * 100);
}
