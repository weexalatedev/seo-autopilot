import { describe, expect, it } from 'vitest';
import { MASTER, addClient as addBare, call, loginAs, makeEnv } from './helpers/http';
import { encryptSecret } from '../src/crypto';
import { handleJob, startRun } from '../src/pipeline';
import { saveSettings } from '../src/settings';
import { checkAlerts } from '../src/alerts';
import { buildRoundup, generateRoundup } from '../src/roundup';
import type { Env, JobMessage } from '../src/types';

/** A client whose site has a (demo) application password, so agents can run. */
async function addClient(env: Env, id: string, name = id) {
  await addBare(env, id, name);
  const enc = await encryptSecret('abcd efgh ijkl mnop', env.ENCRYPTION_KEY!);
  await env.DB.prepare('UPDATE sites SET wp_app_password_enc = ?1 WHERE client_id = ?2').bind(enc, id).run();
}

/** Runs every queued job (and the jobs they queue) to completion. */
async function drain(env: Env) {
  const q = (env.JOBS as any).sent as JobMessage[];
  for (let i = 0; i < 50 && q.length; i++) await handleJob(env, q.shift()!);
}

const statuses = async (env: Env, clientId: string, kind = 'meta') =>
  (await env.DB.prepare('SELECT status, approved_by, post_id FROM approvals WHERE client_id = ?1 AND kind = ?2').bind(clientId, kind).all<any>()).results;

async function fullRun(env: Env, clientId: string) {
  const runId = await startRun(env, { clientId, type: 'full', triggeredBy: 'manual' });
  await drain(env);
  return (await env.DB.prepare('SELECT status, error FROM runs WHERE id = ?1').bind(runId).first<any>());
}

describe('automation modes', () => {
  it('approve mode (default) leaves drafts waiting', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    const run = await fullRun(env, 'cl_a');
    expect(run.status).toBe('done');
    const rows = await statuses(env, 'cl_a');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r: any) => r.status === 'pending')).toBe(true);
  });

  it('auto mode applies drafts straight away, except protected pages', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    // First find which pages get drafts, then protect one of them.
    const probe = makeEnv();
    await addClient(probe, 'cl_a');
    await fullRun(probe, 'cl_a');
    const ids = (await statuses(probe, 'cl_a')).map((r: any) => r.post_id);
    expect(ids.length).toBeGreaterThan(0);

    await saveSettings(env, 'cl_a', { meta_mode: 'auto', protected_post_ids: [ids[0]] });
    const run = await fullRun(env, 'cl_a');
    expect(run.status).toBe('done');
    const rows = await statuses(env, 'cl_a');
    const prot = rows.filter((r: any) => r.post_id === ids[0]);
    const rest = rows.filter((r: any) => r.post_id !== ids[0]);
    expect(prot.every((r: any) => r.status === 'pending')).toBe(true);
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.every((r: any) => r.status === 'published' && r.approved_by === 'auto-apply')).toBe(true);

    // The change log shows them, and one-click undo works.
    const log = await call(env, 'GET', '/api/clients/cl_a/changes', { token: MASTER });
    expect(log.json.changes.length).toBe(rest.length);
    const first = log.json.changes[0];
    expect(first.can_undo).toBe(true);
    const undo = await call(env, 'POST', `/api/approvals/${first.id}/revert`, { token: MASTER });
    expect(undo.status).toBe(200);
    const after = await call(env, 'GET', '/api/clients/cl_a/changes', { token: MASTER });
    expect(after.json.changes.find((x: any) => x.id === first.id).status).toBe('reverted');
  });

  it('off mode skips the step entirely', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await saveSettings(env, 'cl_a', { meta_mode: 'off' });
    const run = await fullRun(env, 'cl_a');
    expect(run.status).toBe('done');
    expect(await statuses(env, 'cl_a')).toHaveLength(0);
  });
});

describe('alerts', () => {
  it('raises once per problem and resolves itself when the problem clears', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await env.DB.prepare("UPDATE sites SET health = 'error' WHERE client_id = 'cl_a'").run();
    await env.DB.prepare("INSERT INTO approvals (id, client_id, site_id, kind, post_id, post_title, after_json, status, created_at) VALUES ('old', 'cl_a', 'site_cl_a', 'meta', 5, 'Old page', '{}', 'pending', '2020-01-01T00:00:00Z')").run();
    await checkAlerts(env, 'cl_a');
    await checkAlerts(env, 'cl_a');
    let open = await call(env, 'GET', '/api/alerts', { token: MASTER });
    expect(open.json.alerts.map((a: any) => a.kind).sort()).toEqual(['stale_approvals', 'wp_connection']);

    await env.DB.prepare("UPDATE sites SET health = 'ok' WHERE client_id = 'cl_a'").run();
    await checkAlerts(env, 'cl_a');
    open = await call(env, 'GET', '/api/alerts', { token: MASTER });
    expect(open.json.alerts.map((a: any) => a.kind)).toEqual(['stale_approvals']);

    const res = await call(env, 'POST', `/api/alerts/${open.json.alerts[0].id}/resolve`, { token: MASTER });
    expect(res.status).toBe(200);
    // A problem that comes back after being resolved gets a fresh alert.
    await checkAlerts(env, 'cl_a');
    open = await call(env, 'GET', '/api/alerts', { token: MASTER });
    expect(open.json.alerts).toHaveLength(1);
  });

  it('flags a big drop in search clicks', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    const ins = "INSERT INTO gsc_snapshots (id, client_id, site_id, kind, period_start, period_end, clicks, impressions) VALUES (?1, 'cl_a', 'site_cl_a', ?2, ?3, ?4, ?5, 1000)";
    await env.DB.prepare(ins).bind('g1', 'baseline', '2026-10-01', '2026-10-28', 200).run();
    await env.DB.prepare(ins).bind('g2', 'weekly', '2026-10-08', '2026-11-04', 200).run();
    await env.DB.prepare(ins).bind('g3', 'weekly', '2026-10-15', '2026-11-11', 100).run();
    await checkAlerts(env, 'cl_a');
    const open = await call(env, 'GET', '/api/alerts?client_id=cl_a', { token: MASTER });
    const drop = open.json.alerts.find((a: any) => a.kind === 'traffic_drop');
    expect(drop.message).toMatch(/fell 50%/);
    expect(drop.severity).toBe('critical');
  });
});

describe('roundups and goals', () => {
  it('builds a roundup with goal progress and saves it without email when email is not set up', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a', 'Chartrick');
    await saveSettings(env, 'cl_a', { goal_monthly_clicks: 400, roundup_emails: ['owner@example.com'] });
    await env.DB.prepare("INSERT INTO gsc_snapshots (id, client_id, site_id, kind, period_start, period_end, clicks, impressions) VALUES ('g1', 'cl_a', 'site_cl_a', 'baseline', '2026-10-01', '2026-10-28', 100, 1000)").run();
    await env.DB.prepare("INSERT INTO gsc_snapshots (id, client_id, site_id, kind, period_start, period_end, clicks, impressions) VALUES ('g2', 'cl_a', 'site_cl_a', 'weekly', '2026-10-08', '2026-11-04', 120, 1100)").run();
    const r = await buildRoundup(env, 'cl_a');
    expect(r.client).toBe('Chartrick');
    expect(r.goals).toEqual([{ metric: 'clicks', label: 'Search clicks (28 days)', target: 400, current: 120, pct: 30 }]);
    expect(r.traffic.clicks).toEqual({ now: 120, prev: 100, change_pct: 20 });

    let fetched = false;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => { fetched = true; return new Response('{}'); }) as typeof fetch;
    try {
      const saved = await generateRoundup(env, 'cl_a');
      expect(saved.emailed).toEqual([]);
      expect(fetched).toBe(false);
    } finally { globalThis.fetch = realFetch; }
    const list = await call(env, 'GET', '/api/clients/cl_a/roundups', { token: MASTER });
    expect(list.json.roundups).toHaveLength(1);

    const goals = await call(env, 'GET', '/api/clients/cl_a/goals', { token: MASTER });
    expect(goals.json.goals[0].pct).toBe(30);
  });

  it('emails the roundup only when the deployment has email set up', async () => {
    const env = makeEnv({ RESEND_API_KEY: 'test-key', ROUNDUP_FROM_EMAIL: 'Reports <r@agency.test>' } as Partial<Env>);
    await addClient(env, 'cl_a');
    await saveSettings(env, 'cl_a', { roundup_emails: ['owner@example.com'] });
    const sent: any[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_u: any, init: any) => { sent.push(JSON.parse(init.body)); return new Response('{"id":"x"}'); }) as typeof fetch;
    try {
      const saved = await generateRoundup(env, 'cl_a');
      expect(saved.emailed).toEqual(['owner@example.com']);
    } finally { globalThis.fetch = realFetch; }
    expect(sent[0].to).toEqual(['owner@example.com']);
    expect(sent[0].text).toMatch(/Weekly SEO roundup/);
  });
});

describe('client portal approvals', () => {
  async function setup() {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await addClient(env, 'cl_b');
    for (const id of ['cl_a', 'cl_b'])
      await env.DB.prepare("INSERT INTO approvals (id, client_id, site_id, kind, post_id, post_title, before_json, after_json, status) VALUES (?1, ?2, ?3, 'meta', 1, 'Home', '{}', '{\"title\":\"New\",\"description\":\"d\"}', 'pending')")
        .bind(`apr_${id}`, id, `site_${id}`).run();
    return env;
  }

  it('is off until the agency turns it on, and only for owners of that client', async () => {
    const env = await setup();
    const owner = await loginAs(env, 'owner@a.test', 'client_owner', 'cl_a');
    const viewer = await loginAs(env, 'viewer@a.test', 'client_viewer', 'cl_a');

    let r = await call(env, 'POST', '/api/portal/approvals/apr_cl_a/approve', { cookie: owner.cookie });
    expect(r.status).toBe(403);

    await saveSettings(env, 'cl_a', { client_can_approve: true });
    expect((await call(env, 'GET', '/api/portal/permissions', { cookie: owner.cookie })).json.can_approve).toBe(true);
    expect((await call(env, 'GET', '/api/portal/permissions', { cookie: viewer.cookie })).json.can_approve).toBe(false);

    r = await call(env, 'POST', '/api/portal/approvals/apr_cl_a/approve', { cookie: viewer.cookie });
    expect(r.status).toBe(403);
    r = await call(env, 'POST', '/api/portal/approvals/apr_cl_b/approve', { cookie: owner.cookie });
    expect(r.status).toBe(404);
    r = await call(env, 'POST', '/api/portal/approvals/apr_cl_a/approve', { cookie: owner.cookie });
    expect(r.status).toBe(200);

    const changes = await call(env, 'GET', '/api/portal/changes', { cookie: owner.cookie });
    expect(changes.json.changes).toHaveLength(1);
    expect(changes.json.changes[0].applied_by).toBeUndefined();
    expect(changes.json.changes[0].can_undo).toBeUndefined();
  });

  it('keeps alerts and roundup creation agency-side', async () => {
    const env = await setup();
    const owner = await loginAs(env, 'owner@a.test', 'client_owner', 'cl_a');
    expect((await call(env, 'GET', '/api/alerts', { cookie: owner.cookie })).status).toBe(403);
    expect((await call(env, 'POST', '/api/clients/cl_a/roundups', { cookie: owner.cookie })).status).toBe(403);
    expect((await call(env, 'GET', '/api/portal/roundups', { cookie: owner.cookie })).status).toBe(200);
  });
});
