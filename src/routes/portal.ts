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
import { actorLabel } from '../auth';
import { listChanges } from '../impacts';
import { goalsFor } from '../roundup';
import { getSettings } from '../settings';
import { publishApproval, rejectApproval } from '../publish';
import { activeVoice, saveVoiceVersion, voiceHistory } from '../voice-store';
import { AGENCY_FIELDS, CLIENT_FIELDS, CLIENT_PROMPT_MAX, clientVoiceView, mergeClientVoice } from '../voice';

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
  const a = c.get('actor')!;
  const cur = await activeVoice(c.env.DB, id);
  const settings = await getSettings(c.env, id);
  const locked = settings.client_voice_locked;
  const agency = isAgencyRole(a.role) || a.kind === 'master';
  return c.json({
    voice: cur ? { version: cur.version, content: clientVoiceView(cur.card), updated_at: cur.created_at } : null,
    locked,
    // Client owners edit unless the agency locked it. Viewers only look. Agency previews read-only here.
    editable: a.role === 'client_owner' && !locked,
    fields: CLIENT_FIELDS,
    prompt_max: CLIENT_PROMPT_MAX,
    history: await voiceHistory(c.env.DB, id, !agency),
  });
});

portalRoutes.put('/api/portal/voice', async (c) => {
  const a = c.get('actor')!;
  if (a.role !== 'client_owner' || !a.clientId) return c.json({ error: 'only the client account owner can change the brand voice' }, 403);
  const id = a.clientId;
  const settings = await getSettings(c.env, id);
  if (settings.client_voice_locked) return c.json({ error: 'your agency has locked brand voice editing for this account' }, 403);
  const b = await c.req.json<{ content: unknown }>().catch(() => ({ content: null }));
  const cur = await activeVoice(c.env.DB, id);
  const merged = mergeClientVoice(cur?.card ?? null, b?.content);
  if (!merged.ok) return c.json({ error: merged.error }, 400);
  const r = await saveVoiceVersion(c.env.DB, id, merged.card, { label: actorLabel(a), role: a.role, email: a.email ?? 'client' });
  return c.json({ ok: true, version: r.version, changed: r.fields.filter((f) => !(AGENCY_FIELDS as readonly string[]).includes(f)) });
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

/** What changed on the site, with before/after search results where measured. */
portalRoutes.get('/api/portal/changes', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const rows = await listChanges(c.env, id);
  // Clients see what changed and how it did; who applied it and undo stay agency-side.
  return c.json({ changes: rows.map(({ applied_by, can_undo, ...r }) => r) });
});

portalRoutes.get('/api/portal/roundups', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const rows = await many<any>(c.env.DB, 'SELECT id, period_start, period_end, content, created_at FROM roundups WHERE client_id = ?1 ORDER BY created_at DESC LIMIT 26', id);
  return c.json({ roundups: rows.map((r) => ({ ...r, content: safeJson(r.content) })) });
});

portalRoutes.get('/api/portal/goals', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  const a = await analyticsSummary(c.env, id);
  return c.json({ goals: goalsFor(await getSettings(c.env, id), a.gsc.latest, a.ga4.latest) });
});

/** Whether this login may approve or reject in the portal: client owners, when the agency turned it on. */
async function canClientApprove(c: Context<AppEnv>, clientId: string): Promise<boolean> {
  const a = c.get('actor');
  if (a.role !== 'client_owner' || a.clientId !== clientId) return false;
  return (await getSettings(c.env, clientId)).client_can_approve;
}

portalRoutes.get('/api/portal/permissions', async (c) => {
  const id = portalClient(c);
  if (!id) return need(c);
  return c.json({ can_approve: await canClientApprove(c, id) });
});

async function ownApproval(c: Context<AppEnv>): Promise<{ id: string } | Response> {
  const a = c.get('actor');
  if (!isClientRole(a.role) || !a.clientId) return c.json({ error: 'client login required' }, 403);
  const apr = await one<{ id: string; client_id: string }>(c.env.DB, 'SELECT id, client_id FROM approvals WHERE id = ?1', c.req.param('aid'));
  if (!apr || apr.client_id !== a.clientId) return c.json({ error: 'not found' }, 404);
  if (!(await canClientApprove(c, a.clientId))) return c.json({ error: 'approvals are handled by your agency' }, 403);
  return { id: apr.id };
}

portalRoutes.post('/api/portal/approvals/:aid/approve', async (c) => {
  const own = await ownApproval(c);
  if (own instanceof Response) return own;
  const r = await publishApproval(c.env, own.id, { by: actorLabel(c.get('actor')) });
  return r.ok ? c.json({ ok: true }) : c.json({ error: r.error }, r.status as 404);
});

portalRoutes.post('/api/portal/approvals/:aid/reject', async (c) => {
  const own = await ownApproval(c);
  if (own instanceof Response) return own;
  const b = await c.req.json<{ reason?: string }>().catch(() => ({}) as { reason?: string });
  const r = await rejectApproval(c.env, own.id, { reason: b.reason, by: actorLabel(c.get('actor')) });
  return r.ok ? c.json({ ok: true }) : c.json({ error: r.error }, r.status as 404);
});
