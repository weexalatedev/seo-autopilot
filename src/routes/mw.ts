// One auth gate for every /api/* route.
//   public:          /api/health, /api/auth/login, /api/webhooks/* (signature-verified), /api/public/* (landing page forms)
//   any signed-in:   /api/auth/*
//   client portal:   /api/portal/* (client logins see only their own client; agency may pass ?client_id=)
//   agency only:     everything else
//   agency admin:    user management, client create/edit, site credentials, automation settings, billing

import type { Context, Next } from 'hono';
import { type AppEnv, isAgencyRole, resolveActor, sameOriginWrite } from '../auth';
import { ensureSchema } from '../schema';

const PUBLIC = (path: string): boolean =>
  path === '/api/health' || path === '/api/auth/login' || path.startsWith('/api/webhooks/') || path.startsWith('/api/public/');

/** Allowed before a forced password change is done. */
const PASSWORD_CHANGE_OK = new Set(['/api/auth/me', '/api/auth/password', '/api/auth/logout']);

export function adminOnly(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (path.startsWith('/api/users') || path.startsWith('/api/admin/') || path === '/api/billing') return true;
  if (m === 'POST' && path === '/api/clients') return true;
  if (m === 'PATCH' && path.startsWith('/api/access-requests/')) return true;
  if (m === 'DELETE') return true;
  if (/^\/api\/clients\/[^/]+$/.test(path) && m === 'PATCH') return true;
  if (/^\/api\/clients\/[^/]+\/(site|settings)$/.test(path) && m !== 'GET') return true;
  return false;
}

export async function authGate(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  const path = c.req.path;
  if (PUBLIC(path)) return next();
  await ensureSchema(c.env.DB);
  const actor = await resolveActor(c);
  if (!actor) return c.json({ error: 'unauthorized' }, 401);
  if (actor.via === 'cookie' && !sameOriginWrite(c)) return c.json({ error: 'cross-site request blocked' }, 403);
  c.set('actor', actor);

  if (actor.mustChangePassword && !PASSWORD_CHANGE_OK.has(path)) {
    return c.json({ error: 'password change required', code: 'password_change_required' }, 403);
  }
  if (path.startsWith('/api/auth/') || path.startsWith('/api/portal/')) return next();
  if (!isAgencyRole(actor.role)) return c.json({ error: 'forbidden' }, 403);
  if (actor.role !== 'agency_admin' && adminOnly(c.req.method, path)) return c.json({ error: 'only agency admins can do this' }, 403);
  return next();
}

export function jsonError(c: Context, err: unknown, status = 500): Response {
  const msg = err instanceof Error ? err.message : String(err);
  return c.json({ error: msg }, status as 500);
}
