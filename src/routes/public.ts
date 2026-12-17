// Public, unauthenticated endpoints used by the landing page.
//   POST /api/public/access-request   — "Request access" form (rate-limited, honeypot)
// Agency-side review lives in accessRequestRoutes below (agency only; status changes are admin only).

import { Hono } from 'hono';
import type { AppEnv } from '../auth';
import { normalizeEmail, sameOriginWrite } from '../auth';
import { exec, insert, many, nowIso, one } from '../db';
import { newId } from '../ids';
import { ensureSchema } from '../schema';

export const publicRoutes = new Hono<AppEnv>();
export const accessRequestRoutes = new Hono<AppEnv>();

const MAX = { name: 120, email: 200, company: 160, website: 300, message: 2000 } as const;
/** At most this many requests per sender IP per hour. */
export const ACCESS_REQUESTS_PER_HOUR = 5;
const STATUSES = ['new', 'contacted', 'accepted', 'declined'] as const;

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');

publicRoutes.post('/api/public/access-request', async (c) => {
  if (!sameOriginWrite(c)) return c.json({ error: 'cross-site request blocked' }, 403);
  await ensureSchema(c.env.DB);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  // Honeypot: real people never fill this hidden field. Pretend success so bots learn nothing.
  if (typeof b.fax === 'string' && b.fax.trim()) return c.json({ ok: true });
  const name = clip(b.name, MAX.name);
  const email = normalizeEmail(typeof b.email === 'string' ? b.email.slice(0, MAX.email) : '');
  if (!name) return c.json({ error: 'please add your name' }, 400);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: 'please add a valid email' }, 400);
  const website = clip(b.website, MAX.website);
  if (website && !/^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(website)) {
    return c.json({ error: 'please check the website address' }, 400);
  }
  const ipHash = await sha256Hex(`ar|${c.req.header('cf-connecting-ip') ?? 'unknown'}`);
  const recent = await one<{ n: number }>(
    c.env.DB,
    "SELECT COUNT(*) AS n FROM access_requests WHERE ip_hash = ?1 AND created_at > datetime('now','-1 hour')",
    ipHash
  );
  if ((recent?.n ?? 0) >= ACCESS_REQUESTS_PER_HOUR) return c.json({ error: 'too many requests, please try again later' }, 429);
  await insert(c.env.DB, 'access_requests', {
    id: newId('req'), name, email, company: clip(b.company, MAX.company), website,
    message: typeof b.message === 'string' ? b.message.trim().slice(0, MAX.message) : '',
    ip_hash: ipHash, status: 'new', created_at: nowIso().replace('T', ' ').slice(0, 19),
  });
  return c.json({ ok: true }, 201);
});

accessRequestRoutes.get('/api/access-requests', async (c) => {
  const rows = await many<any>(
    c.env.DB,
    'SELECT id, name, email, company, website, message, status, created_at FROM access_requests ORDER BY created_at DESC LIMIT 200'
  );
  return c.json({ requests: rows, new_count: rows.filter((r) => r.status === 'new').length });
});

accessRequestRoutes.patch('/api/access-requests/:id', async (c) => {
  const b = await c.req.json<{ status?: string }>().catch(() => ({}) as { status?: string });
  if (!b.status || !(STATUSES as readonly string[]).includes(b.status)) return c.json({ error: `status must be one of ${STATUSES.join(', ')}` }, 400);
  const row = await one<{ id: string }>(c.env.DB, 'SELECT id FROM access_requests WHERE id = ?1', c.req.param('id'));
  if (!row) return c.json({ error: 'not found' }, 404);
  await exec(c.env.DB, 'UPDATE access_requests SET status = ?2 WHERE id = ?1', row.id, b.status);
  return c.json({ ok: true });
});
