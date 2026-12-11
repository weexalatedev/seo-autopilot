// Work API: runs, approvals (the human-in-the-loop gate), agent log, artifacts,
// and the Razorpay webhook (signature-verified, never hand-edited billing state).

import { Hono } from 'hono';
import { billingRequired } from '../billing';
import { reportPdfResponse } from '../reports';
import type { Env, RunType } from '../types';
import { ensureSchema } from '../schema';
import { exec, insert, many, nowIso, one } from '../db';
import { newId } from '../ids';
import { startRun } from '../pipeline';
import { publishApproval, rejectApproval, revertApproval } from '../publish';
import { type AppEnv, actorLabel } from '../auth';

export const workRoutes = new Hono<AppEnv>();


workRoutes.post('/api/clients/:id/runs', async (c) => {
  await ensureSchema(c.env.DB);
  const b = await c.req.json<{ type?: RunType }>().catch(() => ({ type: 'full' as RunType }));
  const type: RunType = (b.type as RunType) ?? 'full';
  if (!['full', 'content', 'report', 'audit'].includes(type)) return c.json({ error: 'type must be full | content | report | audit' }, 400);
  try {
    const runId = await startRun(c.env, { clientId: c.req.param('id'), type, triggeredBy: 'manual' });
    return c.json({ ok: true, run_id: runId, type }, 202);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
  }
});

workRoutes.get('/api/clients/:id/runs', async (c) => {
  await ensureSchema(c.env.DB);
  const rows = await many<any>(
    c.env.DB,
    'SELECT id, type, status, triggered_by, error, cost_paise, created_at, started_at, finished_at FROM runs WHERE client_id = ?1 ORDER BY created_at DESC LIMIT 50',
    c.req.param('id')
  );
  return c.json({ runs: rows });
});

workRoutes.get('/api/runs/:id', async (c) => {
  await ensureSchema(c.env.DB);
  const run = await one<any>(c.env.DB, 'SELECT * FROM runs WHERE id = ?1', c.req.param('id'));
  if (!run) return c.json({ error: 'not found' }, 404);
  const steps = await many<any>(
    c.env.DB,
    'SELECT agent, status, model, tokens_in, tokens_out, cost_paise, detail, created_at FROM run_steps WHERE run_id = ?1 ORDER BY created_at ASC',
    c.req.param('id')
  );
  return c.json({ run, steps });
});

workRoutes.get('/api/clients/:id/approvals', async (c) => {
  await ensureSchema(c.env.DB);
  const status = c.req.query('status') ?? 'pending';
  const rows = await many<any>(
    c.env.DB,
    `SELECT a.id, a.kind, a.post_id, a.post_title, a.before_json, a.after_json, a.status, a.reject_reason, a.approved_by, a.approved_at,
            a.published_at, a.created_at, s.wp_url
       FROM approvals a LEFT JOIN sites s ON s.id = a.site_id
      WHERE a.client_id = ?1 AND a.status = ?2 ORDER BY a.created_at DESC LIMIT 100`,
    c.req.param('id'), status
  );
  return c.json({ approvals: rows });
});

/** Approve (optionally with edits) → publish to WP under the site lock → verify. */
workRoutes.post('/api/approvals/:id/approve', async (c) => {
  const b = await c.req.json<{ edits?: Record<string, unknown> }>().catch(() => ({}) as { edits?: Record<string, unknown> });
  const r = await publishApproval(c.env, c.req.param('id'), { edits: b.edits, by: actorLabel(c.get('actor')) });
  return r.ok ? c.json({ ok: true, status: r.status }) : c.json({ error: r.error }, r.status as 404);
});

workRoutes.post('/api/approvals/:id/reject', async (c) => {
  const b = await c.req.json<{ reason?: string }>().catch(() => ({}) as { reason?: string });
  const r = await rejectApproval(c.env, c.req.param('id'), { reason: b.reason, by: actorLabel(c.get('actor')) });
  return r.ok ? c.json({ ok: true }) : c.json({ error: r.error }, r.status as 404);
});

/** Undo a published change (restores the old title/description, or un-publishes a post). */
workRoutes.post('/api/approvals/:id/revert', async (c) => {
  const r = await revertApproval(c.env, c.req.param('id'), { by: actorLabel(c.get('actor')) });
  return r.ok ? c.json({ ok: true, status: r.status }) : c.json({ error: r.error }, r.status as 404);
});

workRoutes.get('/api/clients/:id/logs', async (c) => {
  await ensureSchema(c.env.DB);
  const limit = Math.min(Number(c.req.query('limit') ?? 100), 500);
  const rows = await many<any>(
    c.env.DB,
    'SELECT agent, action, before_val, after_val, cost_paise, status, run_id, created_at FROM agent_logs WHERE client_id = ?1 ORDER BY created_at DESC LIMIT ?2',
    c.req.param('id'), limit
  );
  return c.json({ logs: rows });
});

workRoutes.get('/api/clients/:id/artifacts', async (c) => {
  await ensureSchema(c.env.DB);
  const type = c.req.query('type');
  const rows = type
    ? await many<any>(c.env.DB, 'SELECT id, type, title, created_at FROM artifacts WHERE client_id = ?1 AND type = ?2 ORDER BY created_at DESC LIMIT 60', c.req.param('id'), type)
    : await many<any>(c.env.DB, 'SELECT id, type, title, created_at FROM artifacts WHERE client_id = ?1 ORDER BY created_at DESC LIMIT 60', c.req.param('id'));
  return c.json({ artifacts: rows });
});

workRoutes.get('/api/artifacts/:id', async (c) => {
  const row = await one<any>(c.env.DB, 'SELECT * FROM artifacts WHERE id = ?1', c.req.param('id'));
  if (!row) return c.json({ error: 'not found' }, 404);
  return c.json(row);
});

/** Download a weekly report's PDF (agency side). */
workRoutes.get('/api/artifacts/:id/pdf', async (c) => {
  const row = await one<{ client_id: string; type: string; content: string }>(c.env.DB, 'SELECT client_id, type, content FROM artifacts WHERE id = ?1', c.req.param('id'));
  return reportPdfResponse(c.env, row);
});

/** Razorpay Subscriptions webhook (§08). Signature verified with HMAC-SHA256.
 * Billing state in D1 mirrors webhooks — never hand-edited. */
workRoutes.post('/api/webhooks/razorpay', async (c) => {
  await ensureSchema(c.env.DB);
  const secret = c.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return c.json({ error: 'RAZORPAY_WEBHOOK_SECRET not configured' }, 503);
  const raw = await c.req.text();
  const sig = c.req.header('x-razorpay-signature') ?? '';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw));
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (sig !== expected) return c.json({ error: 'invalid signature' }, 401);

  const evt = JSON.parse(raw) as { event: string; payload?: any };
  const sub = evt.payload?.subscription?.entity;
  const payment = evt.payload?.payment?.entity;
  let handled = 'ignored';

  if (evt.event === 'subscription.activated' && sub) {
    await exec(c.env.DB, "UPDATE subscriptions SET status = 'active' WHERE razorpay_subscription_id = ?1", sub.id);
    await exec(c.env.DB, "UPDATE clients SET status = 'active' WHERE id = (SELECT client_id FROM subscriptions WHERE razorpay_subscription_id = ?1)", sub.id);
    handled = 'subscription activated — agents start running';
  } else if (evt.event === 'payment.captured' && payment) {
    const clientId = sub
      ? (await one<{ client_id: string }>(c.env.DB, 'SELECT client_id FROM subscriptions WHERE razorpay_subscription_id = ?1', sub.id))?.client_id
      : null;
    if (clientId) {
      await insert(c.env.DB, 'invoices', {
        id: newId('inv'), client_id: clientId, razorpay_payment_id: payment.id,
        amount: payment.amount, status: 'captured', period: null, created_at: nowIso(),
      });
      if (sub?.current_end) {
        await exec(c.env.DB, 'UPDATE subscriptions SET next_charge_at = ?2 WHERE razorpay_subscription_id = ?1', sub.id, new Date(sub.current_end * 1000).toISOString());
      }
    }
    handled = 'invoice linked in portal';
  } else if (evt.event === 'payment.failed' && payment) {
    handled = 'email client + Razorpay retries 3 days; pause runs after 7 days unpaid (weeks 5–6 scope)';
  } else if (evt.event === 'subscription.cancelled' && sub) {
    await exec(c.env.DB, "UPDATE subscriptions SET status = 'cancelled' WHERE razorpay_subscription_id = ?1", sub.id);
    handled = 'finish the paid month, then stop runs; offer log/report export';
  }
  return c.json({ ok: true, event: evt.event, handled });
});

/** Agency-wide views for the dashboard shell (cross-client, admin-scoped). */
workRoutes.get('/api/approvals', async (c) => {
  await ensureSchema(c.env.DB);
  const status = c.req.query('status') ?? 'pending';
  const rows = await many<any>(
    c.env.DB,
    `SELECT a.id, a.kind, a.post_id, a.post_title, a.before_json, a.after_json, a.status, a.created_at, a.run_id, a.client_id,
            cl.name AS client_name, cl.slug AS client_slug, s.wp_url
       FROM approvals a JOIN clients cl ON cl.id = a.client_id LEFT JOIN sites s ON s.id = a.site_id
      WHERE a.status = ?1 ORDER BY a.created_at DESC LIMIT 100`,
    status
  );
  return c.json({ approvals: rows });
});

workRoutes.get('/api/logs', async (c) => {
  await ensureSchema(c.env.DB);
  const limit = Math.min(Number(c.req.query('limit') ?? 150), 500);
  const agent = c.req.query('agent');
  const rows = agent
    ? await many<any>(
        c.env.DB,
        `SELECT l.*, cl.name AS client_name, cl.slug AS client_slug
           FROM agent_logs l JOIN clients cl ON cl.id = l.client_id
          WHERE l.agent = ?1 ORDER BY l.created_at DESC LIMIT ?2`,
        agent, limit
      )
    : await many<any>(
        c.env.DB,
        `SELECT l.*, cl.name AS client_name, cl.slug AS client_slug
           FROM agent_logs l JOIN clients cl ON cl.id = l.client_id
          ORDER BY l.created_at DESC LIMIT ?1`,
        limit
      );
  return c.json({ logs: rows });
});

workRoutes.get('/api/runs', async (c) => {
  await ensureSchema(c.env.DB);
  const rows = await many<any>(
    c.env.DB,
    `SELECT r.id, r.type, r.status, r.triggered_by, r.error, r.cost_paise, r.created_at, r.started_at, r.finished_at, r.client_id,
            cl.name AS client_name, cl.slug AS client_slug
       FROM runs r JOIN clients cl ON cl.id = r.client_id
      ORDER BY r.created_at DESC LIMIT 60`
  );
  return c.json({ runs: rows });
});

workRoutes.get('/api/billing', async (c) => {
  await ensureSchema(c.env.DB);
  const subs = await many<any>(
    c.env.DB,
    `SELECT s.*, cl.name AS client_name, cl.slug AS client_slug, cl.plan, cl.monthly_fee
       FROM subscriptions s JOIN clients cl ON cl.id = s.client_id
      ORDER BY s.created_at DESC LIMIT 50`
  );
  const invoices = await many<any>(
    c.env.DB,
    `SELECT i.*, cl.name AS client_name, cl.slug AS client_slug
       FROM invoices i JOIN clients cl ON cl.id = i.client_id
      ORDER BY i.created_at DESC LIMIT 50`
  );
  return c.json({ billing_required: billingRequired(c.env), subscriptions: subs, invoices });
});
