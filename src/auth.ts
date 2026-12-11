// Team and client logins.
// - Passwords: PBKDF2-SHA256, 100,000 iterations (the Workers runtime maximum), random 16-byte salt.
//   The iteration count is stored in the hash, so it can be raised later without breaking old hashes.
// - Sessions: a random 32-byte token in an HttpOnly cookie; only its SHA-256 is stored in D1.
// - The ADMIN_TOKEN secret still works as a "master" bearer token (break-glass + first setup).

import type { Context } from 'hono';
import type { Env } from './types';
import { exec, one, nowIso } from './db';
import { safeEqual } from './crypto';

export type Role = 'agency_admin' | 'agency_editor' | 'client_owner' | 'client_viewer';
export const ROLES: Role[] = ['agency_admin', 'agency_editor', 'client_owner', 'client_viewer'];

export interface Actor {
  kind: 'master' | 'user';
  via: 'bearer' | 'cookie';
  role: Role;
  userId: string | null;
  clientId: string | null;
  email: string | null;
  name: string | null;
  mustChangePassword: boolean;
  sessionId: string | null;
}

export type AppEnv = { Bindings: Env; Variables: { actor: Actor } };

export const SESSION_COOKIE = 'sp_session';
export const SESSION_TTL_DAYS = 14;
export const PBKDF2_ITERATIONS = 100_000;
export const MIN_PASSWORD_LENGTH = 10;
export const LOGIN_MAX_ATTEMPTS = 10;
export const LOGIN_WINDOW_MINUTES = 15;

/** A short label for logs: "Priya (priya@x.com)" or "Admin token". */
export function actorLabel(a: Actor): string {
  if (a.kind === 'master') return 'admin token';
  return a.name ? `${a.name} (${a.email})` : String(a.email);
}

export const isAgencyRole = (r: Role): boolean => r === 'agency_admin' || r === 'agency_editor';
export const isClientRole = (r: Role): boolean => r === 'client_owner' || r === 'client_viewer';

// ---------- encoding helpers ----------

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s);
}

function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64url(bytes: Uint8Array): string {
  return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- passwords ----------

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, iterations);
  return `pbkdf2$${iterations}$${b64(salt)}$${b64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS) return false;
  const hash = await pbkdf2(password, unb64(parts[2]), iterations);
  return safeEqual(b64(hash), parts[3]);
}

/** A random temporary password (shown once, must be changed at first login). */
export function tempPassword(length = 16): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string') return 'password is required';
  if (pw.length < MIN_PASSWORD_LENGTH) return `password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (pw.length > 200) return 'password is too long';
  return null;
}

export function normalizeEmail(e: unknown): string | null {
  if (typeof e !== 'string') return null;
  const v = e.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 200 ? v : null;
}

// ---------- sessions ----------

export async function createSession(db: D1Database, userId: string): Promise<{ token: string; expiresAt: string }> {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400_000).toISOString();
  await exec(db, 'INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)', await sha256Hex(token), userId, expiresAt, nowIso());
  return { token, expiresAt };
}

export function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=') || null;
  }
  return null;
}

interface UserRow {
  id: string; email: string; name: string; role: Role; client_id: string | null;
  status: string; must_change_password: number;
}

async function actorFromSession(db: D1Database, token: string, via: Actor['via']): Promise<Actor | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const sid = await sha256Hex(token);
  const row = await one<UserRow & { expires_at: string }>(
    db,
    `SELECT u.id, u.email, u.name, u.role, u.client_id, u.status, u.must_change_password, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?1`,
    sid
  );
  if (!row) return null;
  if (row.expires_at <= nowIso()) {
    await exec(db, 'DELETE FROM sessions WHERE id = ?1', sid);
    return null;
  }
  if (row.status !== 'active' || !ROLES.includes(row.role)) return null;
  if (isClientRole(row.role) && !row.client_id) return null;
  return {
    kind: 'user', via, role: row.role, userId: row.id, clientId: isClientRole(row.role) ? row.client_id : null,
    email: row.email, name: row.name, mustChangePassword: row.must_change_password === 1, sessionId: sid,
  };
}

/** Who is calling? Bearer ADMIN_TOKEN (master), bearer session token, or the session cookie. */
export async function resolveActor(c: Context<AppEnv>): Promise<Actor | null> {
  const auth = c.req.header('authorization') ?? '';
  const bearer = /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : '';
  if (bearer) {
    const master = c.env.ADMIN_TOKEN;
    if (master && safeEqual(bearer, master)) {
      return { kind: 'master', via: 'bearer', role: 'agency_admin', userId: null, clientId: null, email: null, name: 'Admin token', mustChangePassword: false, sessionId: null };
    }
    return actorFromSession(c.env.DB, bearer, 'bearer');
  }
  const cookie = readCookie(c.req.header('cookie'), SESSION_COOKIE);
  return cookie ? actorFromSession(c.env.DB, cookie, 'cookie') : null;
}

/** Cookie-authenticated writes must come from our own pages (CSRF defence on top of SameSite=Lax). */
export function sameOriginWrite(c: Context<AppEnv>): boolean {
  const method = c.req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const self = new URL(c.req.url).origin;
  const allowed = new Set([self]);
  if (c.env.APP_BASE_URL) {
    try { allowed.add(new URL(c.env.APP_BASE_URL).origin); } catch { /* ignore a bad value */ }
  }
  const origin = c.req.header('origin');
  if (origin) return allowed.has(origin);
  return c.req.header('sec-fetch-site') === 'same-origin';
}

// ---------- login rate limit ----------

/** Returns true when this email+IP has used up its attempts for the current window. */
export async function loginLimited(db: D1Database, key: string): Promise<boolean> {
  const row = await one<{ count: number; window_start: string }>(db, 'SELECT count, window_start FROM login_attempts WHERE key = ?1', key);
  if (!row) return false;
  const windowEnds = new Date(row.window_start).getTime() + LOGIN_WINDOW_MINUTES * 60_000;
  return Date.now() < windowEnds && row.count >= LOGIN_MAX_ATTEMPTS;
}

export async function recordLoginFailure(db: D1Database, key: string): Promise<void> {
  const row = await one<{ count: number; window_start: string }>(db, 'SELECT count, window_start FROM login_attempts WHERE key = ?1', key);
  const windowEnds = row ? new Date(row.window_start).getTime() + LOGIN_WINDOW_MINUTES * 60_000 : 0;
  if (!row || Date.now() >= windowEnds) {
    await exec(db, 'INSERT OR REPLACE INTO login_attempts (key, count, window_start) VALUES (?1, 1, ?2)', key, nowIso());
  } else {
    await exec(db, 'UPDATE login_attempts SET count = count + 1 WHERE key = ?1', key);
  }
}

export async function clearLoginFailures(db: D1Database, key: string): Promise<void> {
  await exec(db, 'DELETE FROM login_attempts WHERE key = ?1', key);
}

/** Burns the same CPU as a real check so unknown emails can't be told apart by timing. */
let dummyHash: string | null = null;
export async function dummyVerify(password: string): Promise<void> {
  if (!dummyHash) dummyHash = await hashPassword('not-a-real-password');
  await verifyPassword(password, dummyHash);
}

