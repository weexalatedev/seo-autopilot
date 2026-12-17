// Agency-side automation endpoints: change log with results, alerts, roundups, goals.
// Undo lives at POST /api/approvals/:id/revert (work.ts).

import { Hono } from 'hono';
import type { AppEnv } from '../auth';
import { many, one } from '../db';
import { listChanges, measureImpacts } from '../impacts';
import { checkAlerts, checkAlertsForAll, resolveAlertById } from '../alerts';
import { buildRoundup, generateRoundup, goalsFor } from '../roundup';
import { getSettings } from '../settings';
import { analyticsSummary } from '../analytics';

export const automationRoutes = new Hono<AppEnv>();

const exists = async (db: D1Database, id: string) => !!(await one(db, 'SELECT id FROM clients WHERE id = ?1', id));
const parse = (s: string) => { try { return JSON.parse(s); } catch { return null; } };

automationRoutes.get('/api/clients/:id/changes', async (c) => {
  const id = c.req.param('id');
  if (!(await exists(c.env.DB, id))) return c.json({ error: 'not found' }, 404);
  return c.json({ changes: await listChanges(c.env, id) });
});

/** Measure before/after Search Console results for changes live 28+ days (also runs after every report). */
automationRoutes.post('/api/clients/:id/changes/measure', async (c) => {
  const id = c.req.param('id');
  if (!(await exists(c.env.DB, id))) return c.json({ error: 'not found' }, 404);
  return c.json({ ok: true, ...(await measureImpacts(c.env, id)) });
});

automationRoutes.get('/api/alerts', async (c) => {
  const status = c.req.query('status') === 'resolved' ? 'resolved' : 'open';
  const clientId = c.req.query('client_id');
  const rows = clientId
    ? await many<any>(c.env.DB, `SELECT a.*, cl.name AS client_name FROM alerts a JOIN clients cl ON cl.id = a.client_id
        WHERE a.status = ?1 AND a.client_id = ?2 ORDER BY a.created_at DESC LIMIT 200`, status, clientId)
    : await many<any>(c.env.DB, `SELECT a.*, cl.name AS client_name FROM alerts a JOIN clients cl ON cl.id = a.client_id
        WHERE a.status = ?1 ORDER BY CASE a.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, a.created_at DESC LIMIT 200`, status);
  return c.json({ alerts: rows.map(({ dedupe_key, ...r }) => r) });
});

automationRoutes.post('/api/alerts/:id/resolve', async (c) => {
  const ok = await resolveAlertById(c.env, c.req.param('id'));
  return ok ? c.json({ ok: true }) : c.json({ error: 'not found or already resolved' }, 404);
});

/** Re-run every alert check now, for one client or all of them. */
automationRoutes.post('/api/alerts/check', async (c) => {
  const clientId = c.req.query('client_id');
  if (clientId) {
    if (!(await exists(c.env.DB, clientId))) return c.json({ error: 'not found' }, 404);
    await checkAlerts(c.env, clientId);
  } else {
    await checkAlertsForAll(c.env);
  }
  return c.json({ ok: true });
});

automationRoutes.get('/api/clients/:id/roundups', async (c) => {
  const id = c.req.param('id');
  const rows = await many<any>(c.env.DB, 'SELECT * FROM roundups WHERE client_id = ?1 ORDER BY created_at DESC LIMIT 26', id);
  return c.json({ roundups: rows.map((r) => ({ ...r, content: parse(r.content) })) });
});

/** Preview this week's roundup without saving or emailing it. */
automationRoutes.get('/api/clients/:id/roundups/preview', async (c) => {
  const id = c.req.param('id');
  if (!(await exists(c.env.DB, id))) return c.json({ error: 'not found' }, 404);
  return c.json({ roundup: await buildRoundup(c.env, id) });
});

/** Save this week's roundup now (emails it only if email is set up for the deployment and client). */
automationRoutes.post('/api/clients/:id/roundups', async (c) => {
  const id = c.req.param('id');
  if (!(await exists(c.env.DB, id))) return c.json({ error: 'not found' }, 404);
  return c.json({ ok: true, ...(await generateRoundup(c.env, id)) });
});

automationRoutes.get('/api/clients/:id/goals', async (c) => {
  const id = c.req.param('id');
  if (!(await exists(c.env.DB, id))) return c.json({ error: 'not found' }, 404);
  const a = await analyticsSummary(c.env, id);
  return c.json({ goals: goalsFor(await getSettings(c.env, id), a.gsc.latest, a.ga4.latest) });
});
