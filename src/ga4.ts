// Google Analytics 4 via the Analytics Data API, using the same service account as
// Search Console. The client adds the service account's email as a Viewer on their
// GA4 property; nothing else is shared. Unconfigured → callers skip GA4 quietly.

import type { Env } from './types';
import { GA4_SCOPE, googleAccessToken } from './gsc';

export interface Ga4Totals {
  sessions: number;
  users: number;
  organic_sessions: number;
  key_events: number;
  engagement_rate: number; // 0..1
}

/** Accepts "123456789" or "properties/123456789"; returns the numeric id or null. */
export function normalizeGa4PropertyId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = /^(?:properties\/)?(\d{5,15})$/.exec(raw.trim());
  return m ? m[1] : null;
}

/** Turns a runReport response (channel rows + TOTAL aggregation) into totals. Exported for tests. */
export function parseGa4Report(body: any): Ga4Totals {
  const names: string[] = (body?.metricHeaders ?? []).map((h: any) => h.name);
  const idx = (n: string) => names.indexOf(n);
  const num = (row: any, n: string) => {
    const i = idx(n);
    return i < 0 ? 0 : Number(row?.metricValues?.[i]?.value ?? 0) || 0;
  };
  const rows: any[] = body?.rows ?? [];
  const total = body?.totals?.[0];
  const sum = (n: string) => rows.reduce((a, r) => a + num(r, n), 0);
  const sessions = total ? num(total, 'sessions') : sum('sessions');
  const engaged = total ? num(total, 'engagedSessions') : sum('engagedSessions');
  const organic = rows
    .filter((r) => String(r?.dimensionValues?.[0]?.value ?? '').toLowerCase() === 'organic search')
    .reduce((a, r) => a + num(r, 'sessions'), 0);
  return {
    sessions: Math.round(sessions),
    // Users are not additive across channels, so prefer the TOTAL row.
    users: Math.round(total ? num(total, 'totalUsers') : sum('totalUsers')),
    organic_sessions: Math.round(organic),
    key_events: Math.round(total ? num(total, 'keyEvents') : sum('keyEvents')),
    engagement_rate: sessions ? engaged / sessions : 0,
  };
}

/** 28-day GA4 totals ending on endDateIso (default today); null when Google isn't configured. */
export async function fetchGa4_28(env: Env, propertyId: string, endDateIso?: string): Promise<Ga4Totals | null> {
  const id = normalizeGa4PropertyId(propertyId);
  if (!id) throw new Error('GA4 property id must be the numeric id, e.g. 123456789');
  const token = await googleAccessToken(env, GA4_SCOPE);
  if (!token) return null;
  const end = endDateIso ?? new Date().toISOString().slice(0, 10);
  const start = new Date(new Date(end).getTime() - 27 * 86400_000).toISOString().slice(0, 10);
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate: start, endDate: end }],
      dimensions: [{ name: 'sessionDefaultChannelGroup' }],
      metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'engagedSessions' }, { name: 'keyEvents' }],
      metricAggregations: ['TOTAL'],
      limit: 50,
    }),
  });
  if (!res.ok) throw new Error(`GA4 report failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return parseGa4Report(await res.json());
}
