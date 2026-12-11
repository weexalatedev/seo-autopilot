// Client portal API: /api/portal/*.
// A client login only ever sees its own client (the id comes from the session, never from the
// request). Agency logins may open any client's portal view with ?client_id= to preview it.
// Nothing here returns fees, AI costs, internal errors, credentials or other clients' data.

import { Hono, type Context } from 'hono';
import { type AppEnv, isAgencyRole, isClientRole } from '../auth';
import { exec, many, one } from '../db';
import { analyticsSummary } from '../analytics';
import { reportPdfResponse } from '../reports';
import { createUser } from './users';

export const portalRoutes = new Hono<AppEnv>();

/** The client this request may see, or null. */
function portalClient(c: Context<AppEnv>): string | null {
  const a = c.get('actor');
  if (isClientRole(a.role)) return a.clientId;
  if (isAgencyRole(a.role)) return c.req.query('client_id') || null;
  return null;
}

const need = (c: Context<AppEnv>) => c.json({ error: 'client_id is required' }, 400);

const safeJson = (s: string | null): unknown => {
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
};

portalRoutes.get('/api/portal/overview', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const client = await one<any>(c.env.DB, 'SELECT id, name, slug, plan, status FROM clients WHERE id = ?1', id);
  if (!client) return c.json({ error: 'not found' }, 404);
  const site = await one<any>(c.env.DB, 'SELECT wp_url, health, last_wp_ok_at, gsc_property_id, ga4_property_id FROM sites WHERE client_id = ?1', id);
  const counts = await one<any>(
    c.env.DB,
    `SELECT
       (SELECT COUNT(*) FROM approvals WHERE client_id = ?1 AND status = 'pending') AS waiting_approval,
       (SELECT COUNT(*) FROM approvals WHERE client_id = ?1 AND status = 'published' AND published_at >= datetime('now','-30 days')) AS changes_30d,
       (SELECT COUNT(*) FROM approvals WHERE client_id = ?1 AND kind = 'content' AND created_at >= datetime('now','-30 days')) AS posts_30d,
       (SELECT COUNT(*) FROM artifacts WHERE client_id = ?1 AND type = 'report') AS reports`,
    id
  );
  const lastRun = await one<any>(c.env.DB, "SELECT type, status, finished_at FROM runs WHERE client_id = ?1 AND status = 'done' ORDER BY finished_at DESC LIMIT 1", id);
  return c.json({
    client,
    site: site ? {
      wp_url: site.wp_url, health: site.health, last_ok_at: site.last_wp_ok_at,
      search_console: !!site.gsc_property_id, analytics: !!site.ga4_property_id,
    } : null,
    counts,
    last_run: lastRun,
    analytics: await analyticsSummary(c.env, id),
  });
});

portalRoutes.get('/api/portal/analytics', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  return c.json(await analyticsSummary(c.env, id));
});

portalRoutes.get('/api/portal/approvals', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const status = c.req.query('status') ?? 'pending';
  const rows = await many<any>(
    c.env.DB,
    `SELECT id, kind, post_title, before_json, after_json, status, created_at, published_at
       FROM approvals WHERE client_id = ?1 AND status = ?2 ORDER BY created_at DESC LIMIT 100`,
    id, status
  );
  return c.json({
    approvals: rows.map((r) => ({ ...r, before: safeJson(r.before_json), after: safeJson(r.after_json), before_json: undefined, after_json: undefined })),
  });
});

portalRoutes.get('/api/portal/activity', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const rows = await many<any>(
    c.env.DB,
    `SELECT agent, action, before_val, after_val, status, created_at FROM agent_logs
      WHERE client_id = ?1 AND status NOT IN ('paused','alert','failed')
      ORDER BY created_at DESC LIMIT 100`,
    id
  );
  return c.json({ activity: rows });
});

portalRoutes.get('/api/portal/reports', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const rows = await many<any>(c.env.DB, "SELECT id, title, content, created_at FROM artifacts WHERE client_id = ?1 AND type = 'report' ORDER BY created_at DESC LIMIT 60", id);
  return c.json({
    reports: rows.map((r) => {
      const j = safeJson(r.content) as any;
      return { id: r.id, title: r.title, created_at: r.created_at, summary: j?.summary ?? null, has_pdf: typeof j?.pdf_key === 'string' };
    }),
  });
});

portalRoutes.get('/api/portal/reports/:rid', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const row = await one<any>(c.env.DB, "SELECT id, title, content, created_at FROM artifacts WHERE id = ?1 AND client_id = ?2 AND type = 'report'", c.req.param('rid'), id);
  if (!row) return c.json({ error: 'not found' }, 404);
  const j = (safeJson(row.content) ?? {}) as any;
  return c.json({
    id: row.id, title: row.title, created_at: row.created_at,
    summary: j.summary ?? null, wins: j.wins ?? [], next: j.next ?? [], numbers: j.numbers ?? null, has_pdf: typeof j.pdf_key === 'string',
  });
});

portalRoutes.get('/api/portal/reports/:rid/pdf', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const row = await one<any>(c.env.DB, 'SELECT client_id, type, content FROM artifacts WHERE id = ?1 AND client_id = ?2', c.req.param('rid'), id);
  return reportPdfResponse(c.env, row);
});

portalRoutes.get('/api/portal/voice', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const row = await one<any>(c.env.DB, 'SELECT version, content, created_at FROM voice_cards WHERE client_id = ?1 AND active = 1 ORDER BY version DESC LIMIT 1', id);
  return c.json({ voice: row ? { version: row.version, content: safeJson(row.content), updated_at: row.created_at } : null });
});

// ---------- the client's own team: owners add and remove view-only logins ----------

portalRoutes.get('/api/portal/users', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const rows = await many<any>(c.env.DB, 'SELECT id, email, name, role, status, last_login_at, created_at FROM users WHERE client_id = ?1 ORDER BY created_at ASC', id);
  return c.json({ users: rows });
});

portalRoutes.post('/api/portal/users', async (c) => {
  const a = c.get('actor');
  if (a.role !== 'client_owner' || !a.clientId) return c.json({ error: 'only the client account owner can add logins here' }, 403);
  const b = await c.req.json<{ email?: unknown; name?: unknown }>().catch(() => null);
  if (!b) return c.json({ error: 'JSON body required' }, 400);
  const r = await createUser(c.env.DB, { email: b.email, name: b.name, role: 'client_viewer', client_id: a.clientId });
  if (!r.ok) return c.json({ error: r.error }, r.status);
  return c.json({ ok: true, id: r.id, temp_password: r.temp_password }, 201);
});

portalRoutes.delete('/api/portal/users/:uid', async (c) => {
  const a = c.get('actor');
  if (a.role !== 'client_owner' || !a.clientId) return c.json({ error: 'only the client account owner can remove logins here' }, 403);
  const uid = c.req.param('uid');
  const u = await one<{ id: string }>(c.env.DB, "SELECT id FROM users WHERE id = ?1 AND client_id = ?2 AND role = 'client_viewer'", uid, a.clientId);
  if (!u) return c.json({ error: 'not found' }, 404);
  await exec(c.env.DB, 'DELETE FROM sessions WHERE user_id = ?1', uid);
  await exec(c.env.DB, 'DELETE FROM users WHERE id = ?1', uid);
  return c.json({ ok: true });
});
