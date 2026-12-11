// Work API: runs, approvals (the human-in-the-loop gate), agent log, artifacts,
// and the Razorpay webhook (signature-verified, never hand-edited billing state).

import { Hono } from 'hono';
import type { Env, RunType } from '../types';
import { ensureSchema } from '../schema';
import { exec, insert, many, nowIso, one } from '../db';
import { newId } from '../ids';
import { startRun } from '../pipeline';
import { withSiteLock } from '../do';
import { applyMeta, publishPost } from '../wp';
import { requireAdmin } from './mw';

export const workRoutes = new Hono<{ Bindings: Env }>();

workRoutes.use('/api/*', async (c, next) => {
  if (c.req.path.startsWith('/api/webhooks/')) return next(); // signature-verified instead
  return requireAdmin(c, next);
});

workRoutes.post('/api/clients/:id/runs', async (c) => {
  await ensureSchema(c.env.DB);
  const b = await c.req.json<{ type?: RunType }>().catch(() => ({ type: 'full' as RunType }));
  const type: RunType = (b.type as RunType) ?? 'full';
  if (!['full', 'content', 'report'].includes(type)) return c.json({ error: 'type must be full | content | report' }, 400);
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
    `SELECT id, kind, post_id, post_title, before_json, after_json, status, reject_reason, approved_by, approved_at, published_at, created_at
       FROM approvals WHERE client_id = ?1 AND status = ?2 ORDER BY created_at DESC LIMIT 100`,
    c.req.param('id'), status
  );
  return c.json({ approvals: rows });
});

/** Approve (optionally with edits) → publish to WP under the site lock → verify. */
workRoutes.post('/api/approvals/:id/approve', async (c) => {
  await ensureSchema(c.env.DB);
  const id = c.req.param('id');
  const apr = await one<any>(c.env.DB, 'SELECT * FROM approvals WHERE id = ?1', id);
  if (!apr) return c.json({ error: 'not found' }, 404);
  if (apr.status !== 'pending') return c.json({ error: `approval is ${apr.status}, not pending` }, 409);
  const b = await c.req.json<{ edits?: Record<string, unknown>; approved_by?: string }>().catch(() => ({}) as any);

  const after = JSON.parse(apr.after_json);
  if (b.edits && typeof b.edits === 'object') Object.assign(after, b.edits);

  const site = await one<any>(c.env.DB, 'SELECT * FROM sites WHERE id = ?1', apr.site_id);
  if (!site) return c.json({ error: 'site missing' }, 500);
  if (!c.env.ENCRYPTION_KEY) return c.json({ error: 'ENCRYPTION_KEY is not configured' }, 503);
  const { decryptSecret } = await import('../crypto');
  const wp = { url: site.wp_url, username: site.wp_username, appPassword: await decryptSecret(site.wp_app_password_enc, c.env.ENCRYPTION_KEY) };

  try {
    await withSiteLock(c.env, apr.site_id, `approve:${apr.id}`, async () => {
      if (apr.kind === 'meta') {
        const audit = await many<{ content: string }>(
          c.env.DB,
          apr.run_id
            ? "SELECT content FROM artifacts WHERE run_id = ?1 AND type = 'audit' ORDER BY created_at DESC LIMIT 1"
            : "SELECT content FROM artifacts WHERE client_id = ?1 AND type = 'audit' ORDER BY created_at DESC LIMIT 1",
          ...(apr.run_id ? [apr.run_id] : [apr.client_id])
        );
        const pages = audit.length ? (JSON.parse(audit[0].content).pages ?? []) : [];
        const wpType = (pages.find((p: any) => p.id === apr.post_id)?.wp_type as 'page' | 'post') ?? 'page';
        const result = await applyMeta(c.env, wp, apr.post_id, wpType, {
          title: String(after.title ?? ''),
          description: String(after.description ?? ''),
          focus_keyword: after.focus_keyword ? String(after.focus_keyword) : undefined,
        });
        if (!result.verified) throw new Error('WP verification failed after meta write — check the site manually before retrying');
      } else {
        if (!apr.post_id) throw new Error('draft post id missing');
        await publishPost(c.env, wp, apr.post_id);
      }
    });

    await exec(
      c.env.DB,
      `UPDATE approvals SET status = 'published', after_json = ?2, edits_json = ?3, approved_by = ?4, approved_at = ?5, published_at = ?5 WHERE id = ?1`,
      id, JSON.stringify(after), b.edits ? JSON.stringify(b.edits) : null, b.approved_by ?? 'agency admin', nowIso()
    );
    const before = apr.before_json ? JSON.parse(apr.before_json) : null;
    await insert(c.env.DB, 'agent_logs', {
      id: newId('log'), client_id: apr.client_id, run_id: apr.run_id, agent: 'you',
      action: `Approved ${apr.kind} change for "${apr.post_title}"`,
      before_val: before ? (before.title ?? '(new draft)') : '(new draft)',
      after_val: String(after.title ?? 'published'),
      cost_paise: 0, status: 'approved', created_at: nowIso(),
    });
    return c.json({ ok: true, status: 'published' });
  } catch (err) {
    await exec(c.env.DB, `UPDATE approvals SET status = 'failed', reject_reason = ?2 WHERE id = ?1`, id, String(err).slice(0, 300));
    await insert(c.env.DB, 'agent_logs', {
      id: newId('log'), client_id: apr.client_id, run_id: apr.run_id, agent: 'you',
      action: `Approval publish failed for "${apr.post_title}"`,
      before_val: null, after_val: String(err).slice(0, 300), cost_paise: 0, status: 'failed', created_at: nowIso(),
    });
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

workRoutes.post('/api/approvals/:id/reject', async (c) => {
  const id = c.req.param('id');
  const apr = await one<any>(c.env.DB, 'SELECT * FROM approvals WHERE id = ?1', id);
  if (!apr) return c.json({ error: 'not found' }, 404);
  if (apr.status !== 'pending') return c.json({ error: `approval is ${apr.status}, not pending` }, 409);
  const b = await c.req.json<{ reason?: string }>().catch(() => ({ reason: '' }) as any);
  await exec(c.env.DB, `UPDATE approvals SET status = 'rejected', reject_reason = ?2, approved_at = ?3 WHERE id = ?1`, id, b.reason ?? 'rejected by agency', nowIso());
  await insert(c.env.DB, 'agent_logs', {
    id: newId('log'), client_id: apr.client_id, run_id: apr.run_id, agent: 'you',
    action: `Rejected ${apr.kind} draft for "${apr.post_title}"`,
    before_val: null, after_val: b.reason ?? 'rejected', cost_paise: 0, status: 'rejected', created_at: nowIso(),
  });
  return c.json({ ok: true });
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
    `SELECT a.id, a.kind, a.post_id, a.post_title, a.status, a.created_at, a.run_id, a.client_id,
            cl.name AS client_name, cl.slug AS client_slug
       FROM approvals a JOIN clients cl ON cl.id = a.client_id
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
  return c.json({ subscriptions: subs, invoices });
});
