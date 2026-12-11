// Google Search Console (and the shared Google service-account login used by GA4 too).
// Access is shared to the service account's email, never passwords.
// Env.GSC_SERVICE_ACCOUNT_JSON holds the full service-account key JSON.
// Unconfigured → callers degrade gracefully (baseline stays "pending").

import type { Env } from './types';

interface GscConfig { clientEmail: string; privateKeyPem: string }

function parseConfig(env: Env): GscConfig | null {
  if (!env.GSC_SERVICE_ACCOUNT_JSON) return null;
  try {
    const j = JSON.parse(env.GSC_SERVICE_ACCOUNT_JSON);
    if (!j.client_email || !j.private_key) return null;
    return { clientEmail: j.client_email, privateKeyPem: j.private_key };
  } catch {
    return null;
  }
}

function pemToDer(pem: string): Uint8Array {
  const b64 = pem.replace(/-----BEGIN[^-]+-----/g, '').replace(/-----END[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlEncodeString(s: string): string {
  return b64url(new TextEncoder().encode(s));
}

const tokenCache = new Map<string, { token: string; until: number }>();

export const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
export const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';

/** True when a Google service-account key is configured (used for both Search Console and GA4). */
export function googleConfigured(env: Env): boolean {
  return parseConfig(env) !== null;
}

/** Service-account access token for one read-only scope; cached for 50 minutes per isolate. */
export async function googleAccessToken(env: Env, scope: string): Promise<string | null> {
  const cfg = parseConfig(env);
  if (!cfg) return null;
  const cacheKey = `${cfg.clientEmail}|${scope}`;
  const hit = tokenCache.get(cacheKey);
  if (hit && hit.until > Date.now()) return hit.token;
  const now = Math.floor(Date.now() / 1000);
  const header = b64urlEncodeString(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64urlEncodeString(JSON.stringify({
    iss: cfg.clientEmail,
    scope,
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  }));
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(cfg.privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  const assertion = `${header}.${claims}.${b64url(sig)}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed: ${res.status}`);
  const body = await res.json<any>();
  const token: string | null = body.access_token ?? null;
  if (token) tokenCache.set(cacheKey, { token, until: Date.now() + 50 * 60_000 });
  return token;
}

const accessToken = (env: Env) => googleAccessToken(env, GSC_SCOPE);

export interface GscTotals { clicks: number; impressions: number; ctr: number; avg_position: number }

/** Top queries for a property (used by the Strategist); null when GSC is unconfigured. */
export async function fetchGscTopQueries(env: Env, propertyId: string, limit = 25): Promise<{ query: string; clicks: number; impressions: number; position: number }[] | null> {
  const token = await accessToken(env);
  if (!token) return null;
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(new Date(end).getTime() - 27 * 86400_000).toISOString().slice(0, 10);
  const url = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(propertyId)}/searchAnalytics/query`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ startDate: start, endDate: end, dimensions: ['query'], rowLimit: limit }),
  });
  if (!res.ok) throw new Error(`GSC query failed: ${res.status}`);
  const body = await res.json<any>();
  return (body.rows ?? []).map((r: any) => ({ query: r.keys?.[0] ?? '', clicks: Math.round(r.clicks ?? 0), impressions: Math.round(r.impressions ?? 0), position: r.position ?? 0 }));
}

/** 28-day totals for a property; null when GSC is not configured for this deployment. */
export async function fetchGsc28(env: Env, propertyId: string, endDateIso?: string): Promise<GscTotals | null> {
  const token = await accessToken(env);
  if (!token) return null;
  const end = endDateIso ?? new Date().toISOString().slice(0, 10);
  const start = new Date(new Date(end).getTime() - 27 * 86400_000).toISOString().slice(0, 10);
  const url = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(propertyId)}/searchAnalytics/query`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ startDate: start, endDate: end, dimensions: ['date'], rowLimit: 250 }),
  });
  if (!res.ok) throw new Error(`GSC query failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const body = await res.json<any>();
  const rows: any[] = body.rows ?? [];
  const clicks = rows.reduce((a, r) => a + (r.clicks ?? 0), 0);
  const impressions = rows.reduce((a, r) => a + (r.impressions ?? 0), 0);
  return {
    clicks: Math.round(clicks),
    impressions: Math.round(impressions),
    ctr: impressions ? clicks / impressions : 0,
    avg_position: rows.length ? rows.reduce((a, r) => a + (r.position ?? 0), 0) / rows.length : 0,
  };
}

/** Search Console totals for one page URL between two dates (inclusive); null when unconfigured. */
export async function fetchGscPage(env: Env, propertyId: string, pageUrl: string, start: string, end: string): Promise<GscTotals | null> {
  const token = await accessToken(env);
  if (!token) return null;
  const url = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(propertyId)}/searchAnalytics/query`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      startDate: start, endDate: end, dimensions: ['page'], rowLimit: 1,
      dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'equals', expression: pageUrl }] }],
    }),
  });
  if (!res.ok) throw new Error(`GSC page query failed: ${res.status}`);
  const r = (await res.json<any>()).rows?.[0];
  return {
    clicks: Math.round(r?.clicks ?? 0), impressions: Math.round(r?.impressions ?? 0),
    ctr: r?.ctr ?? 0, avg_position: r?.position ?? 0,
  };
}
