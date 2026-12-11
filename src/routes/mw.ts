import { Hono } from 'hono';
import { safeEqual } from '../crypto';
import type { Env } from '../types';

export type AppEnv = { Bindings: Env };

/** Bearer-token admin auth (MVP). Clerk Organisations replace this in weeks 3–4 —
 * the role model (Agency Admin / Agency Editor / Client Owner / Client Viewer) stays. */
export async function requireAdmin(c: any, next: () => Promise<void>): Promise<Response | void> {
  const expected = c.env.ADMIN_TOKEN;
  if (!expected) return c.json({ error: 'ADMIN_TOKEN is not configured' }, 503);
  const got = (c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!got || !safeEqual(got, expected)) return c.json({ error: 'unauthorized' }, 401);
  await next();
}

export function jsonError(c: any, err: unknown, status = 500): Response {
  const msg = err instanceof Error ? err.message : String(err);
  return c.json({ error: msg }, status as any);
}
