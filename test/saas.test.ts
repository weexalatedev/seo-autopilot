import { describe, expect, it } from 'vitest';
import { app } from '../src/index';
import { MASTER, addClient, call, loginAs, makeEnv } from './helpers/http';
import { loadCtx, systemFromVoice } from '../src/agents/common';
import { normalizeVoiceCard, GLOBAL_PROMPT_MAX } from '../src/voice';
import { ACCESS_REQUESTS_PER_HOUR } from '../src/routes/public';
import type { Env } from '../src/types';

async function page(env: Env, path: string) {
  const res = await app.fetch(new Request(`https://seo.test${path}`, { redirect: 'manual' }), env,
    { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
  return { status: res.status, text: await res.text(), headers: res.headers };
}

describe('public site', () => {
  it('serves the landing page at / and the app at /app', async () => {
    const env = makeEnv();
    const home = await page(env, '/');
    expect(home.status).toBe(200);
    expect(home.text).toContain('id="request-access"');
    expect(home.text).toContain('href="/app"');
    expect(home.headers.get('x-frame-options')).toBe('DENY');
    const appPage = await page(env, '/app');
    expect(appPage.status).toBe(200);
    expect(appPage.text).toContain('src="/app.js"');
    expect((await page(env, '/login')).headers.get('location')).toBe('/app');
    expect((await page(env, '/no-such-page')).headers.get('location')).toBe('/');
    expect((await page(env, '/landing.css')).status).toBe(200);
  });

  it('takes access requests, with validation, a honeypot and a rate limit', async () => {
    const env = makeEnv();
    const ok = await call(env, 'POST', '/api/public/access-request', { body: { name: 'Asha', email: 'Asha@Example.com', company: 'Asha Co', website: 'example.com', message: 'Hi' } });
    expect(ok.status).toBe(201);
    expect((await call(env, 'POST', '/api/public/access-request', { body: { name: '', email: 'a@b.co' } })).status).toBe(400);
    expect((await call(env, 'POST', '/api/public/access-request', { body: { name: 'A', email: 'not-an-email' } })).status).toBe(400);
    expect((await call(env, 'POST', '/api/public/access-request', { body: { name: 'A', email: 'a@b.co' }, origin: 'https://evil.test' })).status).toBe(403);
    const bot = await call(env, 'POST', '/api/public/access-request', { body: { name: 'Bot', email: 'bot@b.co', fax: 'x' } });
    expect(bot.status).toBe(200);

    const list = await call(env, 'GET', '/api/access-requests', { token: MASTER });
    expect(list.json.requests).toHaveLength(1);
    expect(list.json.requests[0].email).toBe('asha@example.com');
    expect(JSON.stringify(list.json)).not.toContain('ip_hash');

    for (let i = 1; i < ACCESS_REQUESTS_PER_HOUR; i++) {
      expect((await call(env, 'POST', '/api/public/access-request', { body: { name: 'A', email: `a${i}@b.co` } })).status).toBe(201);
    }
    expect((await call(env, 'POST', '/api/public/access-request', { body: { name: 'A', email: 'late@b.co' } })).status).toBe(429);
    expect((await call(env, 'POST', '/api/public/access-request', { body: { name: 'A', email: 'other@b.co' }, ip: '9.9.9.9' })).status).toBe(201);
  });

  it('shows access requests to the agency only, and only admins change them', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await call(env, 'POST', '/api/public/access-request', { body: { name: 'Asha', email: 'asha@example.com' } });
    const id = (await call(env, 'GET', '/api/access-requests', { token: MASTER })).json.requests[0].id;
    const client = await loginAs(env, 'owner@a.test', 'client_owner', 'cl_a');
    expect((await call(env, 'GET', '/api/access-requests', { cookie: client.cookie })).status).toBe(403);
    const editor = await loginAs(env, 'ed@agency.test', 'agency_editor');
    expect((await call(env, 'GET', '/api/access-requests', { cookie: editor.cookie })).status).toBe(200);
    expect((await call(env, 'PATCH', `/api/access-requests/${id}`, { cookie: editor.cookie, body: { status: 'contacted' } })).status).toBe(403);
    expect((await call(env, 'PATCH', `/api/access-requests/${id}`, { token: MASTER, body: { status: 'nope' } })).status).toBe(400);
    expect((await call(env, 'PATCH', `/api/access-requests/${id}`, { token: MASTER, body: { status: 'contacted' } })).status).toBe(200);
    expect((await call(env, 'GET', '/api/access-requests', { token: MASTER })).json.requests[0].status).toBe('contacted');
  });
});

describe('no demo data in production', () => {
  it('never seeds demo data unless DEMO_MODE=1 and it is asked for', async () => {
    const prod = makeEnv({ DEMO_MODE: undefined, AI_MOCK: undefined });
    const r = await call(prod, 'POST', '/api/admin/bootstrap', { token: MASTER, body: { demo: true } });
    expect(r.json).toMatchObject({ ok: true, seeded: false, demo_disabled: true });
    expect((await call(prod, 'GET', '/api/clients', { token: MASTER })).json.clients).toHaveLength(0);
    expect((await call(prod, 'GET', '/api/auth/me', { token: MASTER })).json.demo_mode).toBe(false);

    const dev = makeEnv();
    expect((await call(dev, 'POST', '/api/admin/bootstrap', { token: MASTER, body: {} })).json.seeded).toBe(false);
    expect((await call(dev, 'POST', '/api/admin/bootstrap', { token: MASTER, body: { demo: true } })).json.seeded).toBe(true);
  });
});

describe('global prompt per client', () => {
  it('cleans the card and caps the global prompt', () => {
    const r = normalizeVoiceCard({ business: ' Acme ', services: 'Repair, Install', global_prompt: '  Always write in British English.  ' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.card.business).toBe('Acme');
      expect(r.card.services).toEqual(['Repair', 'Install']);
      expect(r.card.global_prompt).toBe('Always write in British English.');
      expect(r.card.banned_words).toEqual([]);
    }
    expect(normalizeVoiceCard({ global_prompt: 'x'.repeat(GLOBAL_PROMPT_MAX + 1) }).ok).toBe(false);
    expect(normalizeVoiceCard({ global_prompt: 5 }).ok).toBe(false);
    expect(normalizeVoiceCard('nope').ok).toBe(false);
  });

  it('puts the saved global prompt into every agent system prompt, ahead of the SEO rules', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    const editor = await loginAs(env, 'ed@agency.test', 'agency_editor');
    const save = await call(env, 'PUT', '/api/clients/cl_a/voice', {
      cookie: editor.cookie,
      body: { content: { business: 'Acme Gensets', tone: 'warm', global_prompt: 'Use "genset", never "generator". Address readers as you.' } },
    });
    expect(save.status).toBe(200);
    const ctx = await loadCtx(env, 'cl_a', 'site_cl_a', 'run_x');
    const sys = systemFromVoice(ctx.voice);
    expect(sys).toContain('CLIENT GLOBAL PROMPT');
    expect(sys).toContain('Use "genset", never "generator".');
    expect(sys.indexOf('CLIENT GLOBAL PROMPT')).toBeLessThan(sys.indexOf('GLOBAL SEO RULES'));
    expect(systemFromVoice({ ...ctx.voice!, global_prompt: '' })).not.toContain('CLIENT GLOBAL PROMPT');

    const versions = (await call(env, 'GET', '/api/clients/cl_a/voice', { cookie: editor.cookie })).json.versions;
    expect(versions[0].created_by).toBe('ed@agency.test');

    const owner = await loginAs(env, 'owner@a.test', 'client_owner', 'cl_a');
    const pv = await call(env, 'GET', '/api/portal/voice', { cookie: owner.cookie });
    expect(pv.json.voice.content.business).toBe('Acme Gensets');
    expect(pv.json.voice.content.global_prompt).toBeUndefined();
  });

  it('refuses a voice card for a client that does not exist', async () => {
    const env = makeEnv();
    expect((await call(env, 'PUT', '/api/clients/nope/voice', { token: MASTER, body: { content: { business: 'x' } } })).status).toBe(404);
  });
});

describe('approvals queue', () => {
  async function setup() {
    const env = makeEnv();
    await addClient(env, 'cl_a', 'Acme');
    await env.DB.prepare("INSERT INTO approvals (id, client_id, site_id, kind, post_id, post_title, before_json, after_json, status, created_at) VALUES ('apr_1', 'cl_a', 'site_cl_a', 'meta', 7, 'About', ?1, ?2, 'pending', '2026-12-01T00:00:00Z')")
      .bind(JSON.stringify({ title: null, description: null, focus_keyword: null }), JSON.stringify({ post_id: 7, title: 'About Acme in Pune', description: 'A proposed description.', focus_keyword: 'acme pune' }))
      .run();
    return env;
  }

  it('returns the current and proposed values on the agency-wide queue, so cards are never blank', async () => {
    const env = await setup();
    const all = await call(env, 'GET', '/api/approvals?status=pending', { token: MASTER });
    expect(all.status).toBe(200);
    const a = all.json.approvals[0];
    expect(a.client_name).toBe('Acme');
    expect(JSON.parse(a.after_json).title).toBe('About Acme in Pune');
    expect(JSON.parse(a.before_json).title).toBeNull();
    expect(a.wp_url).toBe('https://example.com');
    const one = await call(env, 'GET', '/api/clients/cl_a/approvals?status=pending', { token: MASTER });
    expect(one.json.approvals[0].wp_url).toBe('https://example.com');
  });

  it('refuses to publish a blank title or description, and leaves the draft pending', async () => {
    const env = await setup();
    for (const edits of [{ title: '   ' }, { description: '' }]) {
      const r = await call(env, 'POST', '/api/approvals/apr_1/approve', { token: MASTER, body: { edits } });
      expect(r.status).toBe(400);
      expect(r.json.error).toMatch(/can't be empty/);
    }
    const row = await env.DB.prepare("SELECT status FROM approvals WHERE id = 'apr_1'").first<{ status: string }>();
    expect(row?.status).toBe('pending');
  });
});
