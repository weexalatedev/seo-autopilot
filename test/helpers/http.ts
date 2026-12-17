import { app } from '../../src/index';
import { makeD1, makeLockNs } from './d1';
import type { Env } from '../../src/types';

/** Tiny in-memory R2 stand-in (put/get only). */
export function memR2() {
  const m = new Map<string, Uint8Array | string>();
  return {
    async put(k: string, v: Uint8Array | string) { m.set(k, v); },
    async get(k: string) { const v = m.get(k); return v === undefined ? null : { body: v }; },
  };
}

export const MASTER = 'master-test-token-0123456789';

export function makeEnv(extra: Partial<Env> = {}): Env {
  return {
    DB: makeD1(), SITE_LOCK: makeLockNs(), ADMIN_TOKEN: MASTER, ENCRYPTION_KEY: 'test-encryption-key',
    DEMO_MODE: '1', AI_MOCK: '1',
    JOBS: { sent: [] as unknown[], async send(m: unknown) { (this.sent as unknown[]).push(m); } },
    REPORTS: memR2(),
    ...extra,
  } as unknown as Env;
}

export interface CallOpts { token?: string; cookie?: string; body?: unknown; origin?: string | null; ip?: string }

export async function call(env: Env, method: string, path: string, o: CallOpts = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': o.ip ?? '1.2.3.4' };
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  if (o.cookie) headers.cookie = `sp_session=${o.cookie}`;
  if (o.origin !== null && method !== 'GET') headers.origin = o.origin ?? 'https://seo.test';
  const res = await app.fetch(
    new Request(`https://seo.test${path}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) }),
    env,
    { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext
  );
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, headers: res.headers };
}

export async function addClient(env: Env, id: string, name = id): Promise<void> {
  await env.DB.prepare("INSERT INTO clients (id, name, slug, monthly_fee) VALUES (?1, ?2, ?3, 0)").bind(id, name, id).run();
  await env.DB.prepare("INSERT INTO sites (id, client_id, wp_url, wp_username, health) VALUES (?1, ?2, 'https://example.com', 'editor', 'ok')").bind(`site_${id}`, id).run();
}

/** Creates a user via the API with the master token, logs in, sets a permanent password. Returns the session token. */
export async function loginAs(env: Env, email: string, role: string, clientId?: string): Promise<{ cookie: string; id: string }> {
  const r = await call(env, 'POST', '/api/users', { token: MASTER, body: { email, role, client_id: clientId, name: email.split('@')[0] } });
  if (r.status !== 201) throw new Error(`create user failed: ${r.status} ${JSON.stringify(r.json)}`);
  const login = await call(env, 'POST', '/api/auth/login', { body: { email, password: r.json.temp_password } });
  const cookie = /sp_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')?.[1];
  if (!cookie) throw new Error('no session cookie');
  const pw = await call(env, 'POST', '/api/auth/password', { cookie, body: { current_password: r.json.temp_password, new_password: 'a-long-new-password-1' } });
  if (pw.status !== 200) throw new Error(`password change failed: ${pw.status} ${JSON.stringify(pw.json)}`);
  return { cookie, id: r.json.id };
}
