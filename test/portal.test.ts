import { describe, expect, it } from 'vitest';
import { MASTER, addClient, call, loginAs, makeEnv } from './helpers/http';
import { normalizeGa4PropertyId, parseGa4Report } from '../src/ga4';
import { refreshAnalytics } from '../src/analytics';
import { startRun } from '../src/pipeline';
import type { Env } from '../src/types';

async function seedClientData(env: Env, id: string) {
  const db = env.DB;
  await db.prepare("INSERT INTO approvals (id, client_id, site_id, kind, post_id, post_title, before_json, after_json, status) VALUES (?1, ?2, ?3, 'meta', 1, ?4, '{}', '{\"title\":\"t\"}', 'pending')")
    .bind(`apr_${id}`, id, `site_${id}`, `Page of ${id}`).run();
  await db.prepare("INSERT INTO agent_logs (id, client_id, agent, action, cost_paise, status) VALUES (?1, ?2, 'meta', ?3, 512, 'done')")
    .bind(`log_${id}`, id, `Fixed title for ${id}`).run();
  await db.prepare("INSERT INTO agent_logs (id, client_id, agent, action, cost_paise, status) VALUES (?1, ?2, 'meta', 'Run paused — daily cap', 0, 'paused')")
    .bind(`logp_${id}`, id).run();
  await db.prepare("INSERT INTO artifacts (id, client_id, type, title, content) VALUES (?1, ?2, 'report', 'Weekly report', ?3)")
    .bind(`rep_${id}`, id, JSON.stringify({ summary: `Report for ${id}`, wins: [], next: [], pdf_key: `reports/${id}/r.pdf`, sources: { gsc: { status: 'error', error: 'secret detail' } } })).run();
  await (env.REPORTS as any).put(`reports/${id}/r.pdf`, '%PDF-1.4 fake');
}

describe('client portal isolation', () => {
  it('shows a client login only its own client, whatever it asks for', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await addClient(env, 'cl_b');
    await seedClientData(env, 'cl_a');
    await seedClientData(env, 'cl_b');
    const { cookie } = await loginAs(env, 'owner@a.test', 'client_owner', 'cl_a');

    const ov = await call(env, 'GET', '/api/portal/overview?client_id=cl_b', { cookie });
    expect(ov.status).toBe(200);
    expect(ov.json.client.id).toBe('cl_a');
    expect(JSON.stringify(ov.json)).not.toMatch(/monthly_fee|cost|ai_cap|password/);

    const apr = await call(env, 'GET', '/api/portal/approvals?client_id=cl_b', { cookie });
    expect(apr.json.approvals.map((a: any) => a.id)).toEqual(['apr_cl_a']);

    const act = await call(env, 'GET', '/api/portal/activity', { cookie });
    expect(act.json.activity).toHaveLength(1);
    expect(act.json.activity[0].cost_paise).toBeUndefined();

    const reps = await call(env, 'GET', '/api/portal/reports', { cookie });
    expect(reps.json.reports.map((r: any) => r.id)).toEqual(['rep_cl_a']);
    const mine = await call(env, 'GET', '/api/portal/reports/rep_cl_a', { cookie });
    expect(mine.json.summary).toBe('Report for cl_a');
    expect(JSON.stringify(mine.json)).not.toContain('secret detail');
    expect((await call(env, 'GET', '/api/portal/reports/rep_cl_b', { cookie })).status).toBe(404);
    expect((await call(env, 'GET', '/api/portal/reports/rep_cl_b/pdf', { cookie })).status).toBe(404);
    expect((await call(env, 'GET', '/api/portal/reports/rep_cl_a/pdf', { cookie })).status).toBe(200);
  });

  it('lets the agency preview any client portal, but needs the client named', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_b');
    const { cookie } = await loginAs(env, 'ed@agency.test', 'agency_editor');
    expect((await call(env, 'GET', '/api/portal/overview', { cookie })).status).toBe(400);
    const ov = await call(env, 'GET', '/api/portal/overview?client_id=cl_b', { cookie });
    expect(ov.json.client.id).toBe('cl_b');
  });

  it('lets an owner add and remove view-only logins for their own client only', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await addClient(env, 'cl_b');
    const owner = await loginAs(env, 'owner@a.test', 'client_owner', 'cl_a');
    const other = await call(env, 'POST', '/api/users', { token: MASTER, body: { email: 'v@b.test', role: 'client_viewer', client_id: 'cl_b' } });

    const added = await call(env, 'POST', '/api/portal/users', { cookie: owner.cookie, body: { email: 'v@a.test', role: 'agency_admin', client_id: 'cl_b' } });
    expect(added.status).toBe(201);
    const row = await env.DB.prepare('SELECT role, client_id FROM users WHERE id = ?1').bind(added.json.id).first<any>();
    expect(row).toEqual({ role: 'client_viewer', client_id: 'cl_a' });

    const list = await call(env, 'GET', '/api/portal/users?client_id=cl_b', { cookie: owner.cookie });
    expect(list.json.users.every((u: any) => u.email.endsWith('@a.test'))).toBe(true);
    expect((await call(env, 'DELETE', `/api/portal/users/${other.json.id}`, { cookie: owner.cookie })).status).toBe(404);
    expect((await call(env, 'DELETE', `/api/portal/users/${owner.id}`, { cookie: owner.cookie })).status).toBe(404);
    expect((await call(env, 'DELETE', `/api/portal/users/${added.json.id}`, { cookie: owner.cookie })).status).toBe(200);

    const viewer = await loginAs(env, 'v2@a.test', 'client_viewer', 'cl_a');
    expect((await call(env, 'POST', '/api/portal/users', { cookie: viewer.cookie, body: { email: 'x@a.test' } })).status).toBe(403);
  });
});

describe('site settings', () => {
  it('lets admins edit the site and checks the values', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    const ed = await loginAs(env, 'ed@agency.test', 'agency_editor');
    expect((await call(env, 'PATCH', '/api/clients/cl_a/site', { cookie: ed.cookie, body: { ga4_property_id: '123456789' } })).status).toBe(403);
    expect((await call(env, 'PATCH', '/api/clients/cl_a/site', { token: MASTER, body: { ga4_property_id: 'G-ABC123' } })).status).toBe(400);
    expect((await call(env, 'PATCH', '/api/clients/cl_a/site', { token: MASTER, body: { wp_url: 'http://insecure.test' } })).status).toBe(400);
    const ok = await call(env, 'PATCH', '/api/clients/cl_a/site', {
      token: MASTER, body: { ga4_property_id: 'properties/123456789', gsc_property_id: 'sc-domain:example.com', wp_url: 'https://new.example.com/path', wp_app_password: 'abcd efgh ijkl mnop' },
    });
    expect(ok.status).toBe(200);
    expect(ok.json.probe.ok).toBe(true);
    const site = await env.DB.prepare('SELECT * FROM sites WHERE client_id = ?1').bind('cl_a').first<any>();
    expect(site.ga4_property_id).toBe('123456789');
    expect(site.wp_url).toBe('https://new.example.com');
    expect(site.wp_app_password_enc).toBeTruthy();
    expect(site.wp_app_password_enc).not.toContain('abcd');
    const detail = await call(env, 'GET', '/api/clients/cl_a', { token: MASTER });
    expect(detail.status).toBe(200);
    expect(detail.json.site.has_app_password).toBe(1);
    expect(JSON.stringify(detail.json)).not.toContain('wp_app_password_enc');
  });
});

describe('GA4', () => {
  it('reads property ids in either form', () => {
    expect(normalizeGa4PropertyId('123456789')).toBe('123456789');
    expect(normalizeGa4PropertyId(' properties/123456789 ')).toBe('123456789');
    expect(normalizeGa4PropertyId('G-XYZ123')).toBeNull();
  });

  it('totals a channel report, taking users from the TOTAL row', () => {
    const v = (...n: number[]) => n.map((x) => ({ value: String(x) }));
    const t = parseGa4Report({
      metricHeaders: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'engagedSessions' }, { name: 'keyEvents' }],
      rows: [
        { dimensionValues: [{ value: 'Organic Search' }], metricValues: v(120, 100, 80, 6) },
        { dimensionValues: [{ value: 'Direct' }], metricValues: v(80, 70, 40, 2) },
      ],
      totals: [{ metricValues: v(200, 150, 120, 8) }],
    });
    expect(t).toEqual({ sessions: 200, users: 150, organic_sessions: 120, key_events: 8, engagement_rate: 0.6 });
  });

  it('skips sources that are not connected or not set up', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    expect(await refreshAnalytics(env, 'cl_a')).toEqual({ gsc: { status: 'not_connected' }, ga4: { status: 'not_connected' } });
    await env.DB.prepare("UPDATE sites SET gsc_property_id = 'sc-domain:a.test', ga4_property_id = '123456789'").run();
    expect(await refreshAnalytics(env, 'cl_a')).toEqual({ gsc: { status: 'not_configured' }, ga4: { status: 'not_configured' } });
  });
});

describe('billing switch', () => {
  it('runs for free by default and needs a subscription only when switched on', async () => {
    const free = makeEnv();
    await addClient(free, 'cl_a');
    await expect(startRun(free, { clientId: 'cl_a', type: 'report', triggeredBy: 'manual' })).resolves.toMatch(/^run_/);

    const paid = makeEnv({ BILLING_REQUIRED: '1' });
    await addClient(paid, 'cl_a');
    await expect(startRun(paid, { clientId: 'cl_a', type: 'report', triggeredBy: 'manual' })).rejects.toThrow(/subscription/);
    await paid.DB.prepare("INSERT INTO subscriptions (id, client_id, razorpay_subscription_id, razorpay_plan_id, status) VALUES ('s1','cl_a','sub_1','plan_1','active')").run();
    await expect(startRun(paid, { clientId: 'cl_a', type: 'report', triggeredBy: 'manual' })).resolves.toMatch(/^run_/);

    const b = await call(free, 'GET', '/api/billing', { token: MASTER });
    expect(b.json.billing_required).toBe(false);
  });
});
