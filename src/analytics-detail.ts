// Detailed Search Console and GA4 data for the Analytics screen: daily series, the previous
// period for comparison, top pages and top queries. Cached per client for 6 hours so the
// screen never waits on Google twice and stays inside the free plan's subrequest budget.

import type { Env } from './types';
import { exec, one } from './db';
import { googleAccessToken, googleConfigured, GA4_SCOPE, GSC_SCOPE } from './gsc';
import { normalizeGa4PropertyId } from './ga4';
import { isDemo } from './wp';

export const RANGES = [7, 28, 90] as const;
export type RangeDays = (typeof RANGES)[number];
export const CACHE_TTL_MS = 6 * 3600_000;

export type Status = 'ok' | 'not_connected' | 'not_configured' | 'error';
export interface GscRow { key: string; clicks: number; impressions: number; ctr: number; position: number }
export interface GscPoint { date: string; clicks: number; impressions: number; ctr: number; position: number }
export interface GscTotalsD { clicks: number; impressions: number; ctr: number; position: number }
export interface Ga4Point { date: string; sessions: number; users: number; engaged: number; key_events: number }
export interface Ga4TotalsD { sessions: number; users: number; engaged: number; key_events: number; engagement_rate: number }

export interface AnalyticsDetail {
  days: RangeDays;
  range: { start: string; end: string };
  demo: boolean;
  fetched_at: string;
  gsc: { status: Status; error?: string; totals?: GscTotalsD; prev?: GscTotalsD; series?: GscPoint[]; pages?: GscRow[]; queries?: GscRow[] };
  ga4: { status: Status; error?: string; totals?: Ga4TotalsD; prev?: Ga4TotalsD; series?: Ga4Point[]; pages?: { key: string; sessions: number; users: number }[] };
}

export function parseRange(v: unknown): RangeDays {
  const n = Number(v);
  return (RANGES as readonly number[]).includes(n) ? (n as RangeDays) : 28;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(new Date(s + 'T00:00:00Z').getTime() + n * 86400_000));

/** Search Console data lags about two days, so ranges end two days ago. */
export function rangeFor(days: RangeDays, today = iso(new Date())): { start: string; end: string; prevStart: string; prevEnd: string } {
  const end = addDays(today, -2);
  const start = addDays(end, -(days - 1));
  const prevEnd = addDays(start, -1);
  return { start, end, prevStart: addDays(prevEnd, -(days - 1)), prevEnd };
}

export function gscTotals(points: GscPoint[]): GscTotalsD {
  const clicks = points.reduce((a, p) => a + p.clicks, 0);
  const impressions = points.reduce((a, p) => a + p.impressions, 0);
  // Position averaged by impressions, as Search Console reports it.
  const posW = points.reduce((a, p) => a + p.position * p.impressions, 0);
  return { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: impressions ? posW / impressions : 0 };
}

export function ga4Totals(points: Ga4Point[]): Ga4TotalsD {
  const sessions = points.reduce((a, p) => a + p.sessions, 0);
  const engaged = points.reduce((a, p) => a + p.engaged, 0);
  return {
    sessions, users: points.reduce((a, p) => a + p.users, 0), engaged,
    key_events: points.reduce((a, p) => a + p.key_events, 0), engagement_rate: sessions ? engaged / sessions : 0,
  };
}

/** Fill missing days with zeros so charts have one point per day. */
export function fillDays<T extends { date: string }>(points: T[], start: string, end: string, zero: (date: string) => T): T[] {
  const by = new Map(points.map((p) => [p.date, p]));
  const out: T[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(by.get(d) ?? zero(d));
  return out;
}

// ---------- demo data (deterministic, so screenshots and tests are stable) ----------

function rnd(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
}

export function demoDetail(days: RangeDays, siteUrl: string, today?: string): AnalyticsDetail {
  const r = rangeFor(days, today);
  const day = (d: string, base: number) => {
    const t = (new Date(d + 'T00:00:00Z').getTime() - new Date('2026-01-01T00:00:00Z').getTime()) / 86400_000;
    const weekday = new Date(d + 'T00:00:00Z').getUTCDay();
    const trend = 1 + t / 900;
    const wk = weekday === 0 || weekday === 6 ? 0.7 : 1;
    return Math.max(0, Math.round(base * trend * wk * (0.8 + rnd(d + base) * 0.4)));
  };
  const gscPoint = (d: string): GscPoint => {
    const impressions = day(d, 620);
    const clicks = Math.round(impressions * (0.035 + rnd('c' + d) * 0.015));
    return { date: d, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: 14 - rnd('p' + d) * 3 };
  };
  const ga4Point = (d: string): Ga4Point => {
    const sessions = day(d, 48);
    const engaged = Math.round(sessions * 0.58);
    return { date: d, sessions, users: Math.round(sessions * 0.82), engaged, key_events: Math.round(sessions * 0.04) };
  };
  const seq = (s: string, e: string) => { const a: string[] = []; for (let d = s; d <= e; d = addDays(d, 1)) a.push(d); return a; };
  const series = seq(r.start, r.end).map(gscPoint);
  const prevSeries = seq(r.prevStart, r.prevEnd).map(gscPoint);
  const ga = seq(r.start, r.end).map(ga4Point);
  const gaPrev = seq(r.prevStart, r.prevEnd).map(ga4Point);
  const base = siteUrl.replace(/\/+$/, '');
  const scale = days / 28;
  const pages: GscRow[] = [
    ['/', 410], ['/silent-genset-service/', 260], ['/diesel-generator-rental/', 190], ['/blog/generator-maintenance-checklist/', 120],
    ['/amc-plans/', 75], ['/contact/', 40],
  ].map(([p, c], i) => {
    const clicks = Math.round((c as number) * scale);
    const impressions = Math.round(clicks * (18 + i * 6));
    return { key: base + p, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: 4 + i * 2.6 };
  });
  const queries: GscRow[] = [
    ['generator service near me', 140], ['silent genset service', 118], ['dg set amc', 86], ['diesel generator rental', 70],
    ['generator repair', 52], ['genset maintenance checklist', 33],
  ].map(([q, c], i) => {
    const clicks = Math.round((c as number) * scale);
    const impressions = Math.round(clicks * (22 + i * 9));
    return { key: q as string, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: 3 + i * 2.2 };
  });
  return {
    days, range: { start: r.start, end: r.end }, demo: true, fetched_at: new Date().toISOString(),
    gsc: { status: 'ok', totals: gscTotals(series), prev: gscTotals(prevSeries), series, pages, queries },
    ga4: {
      status: 'ok', totals: ga4Totals(ga), prev: ga4Totals(gaPrev), series: ga,
      pages: pages.map((p) => ({ key: p.key, sessions: Math.round(p.clicks * 1.3), users: Math.round(p.clicks * 1.1) })),
    },
  };
}

// ---------- live data ----------

async function gscQuery(token: string, property: string, body: unknown): Promise<any[]> {
  const res = await fetch(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Search Console said ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return (await res.json<any>()).rows ?? [];
}

const gscRow = (r: any): GscRow => ({
  key: r.keys?.[0] ?? '', clicks: Math.round(r.clicks ?? 0), impressions: Math.round(r.impressions ?? 0), ctr: r.ctr ?? 0, position: r.position ?? 0,
});

async function liveGsc(env: Env, property: string, r: ReturnType<typeof rangeFor>): Promise<AnalyticsDetail['gsc']> {
  const token = await googleAccessToken(env, GSC_SCOPE);
  if (!token) return { status: 'not_configured' };
  const [daily, pages, queries] = await Promise.all([
    gscQuery(token, property, { startDate: r.prevStart, endDate: r.end, dimensions: ['date'], rowLimit: 500 }),
    gscQuery(token, property, { startDate: r.start, endDate: r.end, dimensions: ['page'], rowLimit: 10 }),
    gscQuery(token, property, { startDate: r.start, endDate: r.end, dimensions: ['query'], rowLimit: 10 }),
  ]);
  const pts: GscPoint[] = daily.map((x) => { const g = gscRow(x); return { date: g.key, clicks: g.clicks, impressions: g.impressions, ctr: g.ctr, position: g.position }; });
  const zero = (date: string): GscPoint => ({ date, clicks: 0, impressions: 0, ctr: 0, position: 0 });
  const series = fillDays(pts.filter((p) => p.date >= r.start), r.start, r.end, zero);
  const prev = pts.filter((p) => p.date <= r.prevEnd);
  return { status: 'ok', totals: gscTotals(series), prev: gscTotals(prev), series, pages: pages.map(gscRow), queries: queries.map(gscRow) };
}

async function liveGa4(env: Env, rawId: string, r: ReturnType<typeof rangeFor>): Promise<AnalyticsDetail['ga4']> {
  const id = normalizeGa4PropertyId(rawId);
  if (!id) return { status: 'error', error: 'GA4 property id must be the numeric id' };
  const token = await googleAccessToken(env, GA4_SCOPE);
  if (!token) return { status: 'not_configured' };
  const run = async (body: unknown) => {
    const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`GA4 said ${res.status}: ${(await res.text()).slice(0, 160)}`);
    return (await res.json<any>()).rows ?? [];
  };
  const metrics = [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'engagedSessions' }, { name: 'keyEvents' }];
  const [daily, pages] = await Promise.all([
    run({ dateRanges: [{ startDate: r.prevStart, endDate: r.end }], dimensions: [{ name: 'date' }], metrics, limit: 500 }),
    run({ dateRanges: [{ startDate: r.start, endDate: r.end }], dimensions: [{ name: 'landingPage' }], metrics: metrics.slice(0, 2), limit: 10,
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }] }),
  ]);
  const num = (row: any, i: number) => Number(row.metricValues?.[i]?.value ?? 0) || 0;
  const pts: Ga4Point[] = daily.map((x: any) => {
    const d = String(x.dimensionValues?.[0]?.value ?? '');
    return { date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, sessions: num(x, 0), users: num(x, 1), engaged: num(x, 2), key_events: num(x, 3) };
  });
  const zero = (date: string): Ga4Point => ({ date, sessions: 0, users: 0, engaged: 0, key_events: 0 });
  const series = fillDays(pts.filter((p) => p.date >= r.start), r.start, r.end, zero);
  return {
    status: 'ok', totals: ga4Totals(series), prev: ga4Totals(pts.filter((p) => p.date <= r.prevEnd)), series,
    pages: pages.map((x: any) => ({ key: String(x.dimensionValues?.[0]?.value ?? ''), sessions: num(x, 0), users: num(x, 1) })),
  };
}

export async function analyticsDetail(env: Env, clientId: string, days: RangeDays, opts: { fresh?: boolean } = {}): Promise<AnalyticsDetail> {
  const site = await one<{ wp_url: string; gsc_property_id: string | null; ga4_property_id: string | null }>(
    env.DB, 'SELECT wp_url, gsc_property_id, ga4_property_id FROM sites WHERE client_id = ?1', clientId);
  const r = rangeFor(days);
  const base: AnalyticsDetail = {
    days, range: { start: r.start, end: r.end }, demo: false, fetched_at: new Date().toISOString(),
    gsc: { status: 'not_connected' }, ga4: { status: 'not_connected' },
  };
  if (!site) return base;
  if (isDemo(env, site.wp_url)) return demoDetail(days, site.wp_url);

  const key = `detail:${days}`;
  if (!opts.fresh) {
    const hit = await one<{ content: string; fetched_at: string }>(env.DB, 'SELECT content, fetched_at FROM analytics_cache WHERE client_id = ?1 AND cache_key = ?2', clientId, key);
    if (hit && Date.now() - Date.parse(hit.fetched_at) < CACHE_TTL_MS) {
      try { return JSON.parse(hit.content); } catch { /* refetch */ }
    }
  }
  const configured = googleConfigured(env);
  const safe = async <T extends { status: Status }>(f: () => Promise<T>): Promise<T | { status: 'error'; error: string }> => {
    try { return await f(); } catch (e) { return { status: 'error', error: String(e instanceof Error ? e.message : e).slice(0, 240) }; }
  };
  const [gsc, ga4] = await Promise.all([
    site.gsc_property_id ? (configured ? safe(() => liveGsc(env, site.gsc_property_id!, r)) : Promise.resolve({ status: 'not_configured' as const })) : Promise.resolve({ status: 'not_connected' as const }),
    site.ga4_property_id ? (configured ? safe(() => liveGa4(env, site.ga4_property_id!, r)) : Promise.resolve({ status: 'not_configured' as const })) : Promise.resolve({ status: 'not_connected' as const }),
  ]);
  const out: AnalyticsDetail = { ...base, gsc, ga4 };
  if (gsc.status === 'ok' || ga4.status === 'ok') {
    const at = new Date().toISOString();
    await exec(env.DB,
      `INSERT INTO analytics_cache (client_id, cache_key, content, fetched_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(client_id, cache_key) DO UPDATE SET content = excluded.content, fetched_at = excluded.fetched_at`,
      clientId, key, JSON.stringify({ ...out, fetched_at: at }), at);
  }
  return out;
}
