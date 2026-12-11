import { describe, expect, it } from 'vitest';
import { MASTER, addClient as addBare, call, loginAs, makeEnv } from './helpers/http';
import { encryptSecret } from '../src/crypto';
import { handleJob, startRun } from '../src/pipeline';
import { saveSettings, getSettings, validateSettings } from '../src/settings';
import { analyzeHtml, applyOnPageOps, cleanOps, detectBuilder } from '../src/onpage';
import { auditSinglePage, scoreAudit, type AuditPage, type SiteSignals } from '../src/seo-audit';
import { routeText, safePublicUrl, findPage } from '../src/skills';
import { demoDetail, rangeFor, analyticsDetail } from '../src/analytics-detail';
import { systemFromVoice } from '../src/agents/common';
import { voiceChanges } from '../src/voice';
import { postForDay } from '../src/cron';
import type { Env, JobMessage } from '../src/types';
import type { LitePage } from '../src/agents/auditor';

async function addClient(env: Env, id: string, name = id) {
  await addBare(env, id, name);
  const enc = await encryptSecret('abcd efgh ijkl mnop', env.ENCRYPTION_KEY!);
  await env.DB.prepare('UPDATE sites SET wp_app_password_enc = ?1 WHERE client_id = ?2').bind(enc, id).run();
}

async function drain(env: Env) {
  const q = (env.JOBS as any).sent as JobMessage[];
  for (let i = 0; i < 80 && q.length; i++) await handleJob(env, q.shift()!);
}

async function run(env: Env, clientId: string, type: 'full' | 'audit' | 'content' = 'full', payload?: Record<string, unknown>) {
  const id = await startRun(env, { clientId, type, triggeredBy: 'manual', payload });
  await drain(env);
  return env.DB.prepare('SELECT status, error FROM runs WHERE id = ?1').bind(id).first<any>();
}

// ---------------------------------------------------------------- on-page analysis and edits

describe('on-page analysis', () => {
  const html = `<!-- wp:paragraph --><p>Silent genset service in Vapi by trained engineers.</p><!-- /wp:paragraph -->
    <h1>Extra heading</h1><h2>What we do</h2><h4>Brands</h4>
    <img src="https://a.test/1.jpg"><img src="https://a.test/2.jpg" alt="Team">
    <p>See <a href="https://a.test/amc/">AMC plans</a> or <a href="https://other.test/">a partner</a>.</p>`;

  it('reads headings, images, links and words', () => {
    const s = analyzeHtml(html, 'https://a.test');
    expect(s.h1).toBe(1);
    expect(s.heading_order_ok).toBe(false);
    expect(s.images).toBe(2);
    expect(s.images_no_alt).toBe(1);
    expect(s.images_no_alt_src).toEqual(['https://a.test/1.jpg']);
    expect(s.links_internal).toBe(1);
    expect(s.links_external).toBe(1);
    expect(s.body_editable).toBe(true);
  });

  it('spots page builders and keeps their bodies off limits', () => {
    const el = '<div data-elementor-type="wp-page" class="elementor"><h2>Hi</h2></div>';
    expect(detectBuilder(el)).toBe('elementor');
    expect(analyzeHtml(el, 'https://a.test').body_editable).toBe(false);
    const ops = cleanOps({ title: 'New title', intro: 'x'.repeat(80), alt_text: [{ src: 'a', alt: 'b' }], demote_extra_h1: true }, false);
    expect(ops).toEqual({ title: 'New title' });
  });

  it('applies heading, alt text, intro and link fixes to the saved body', () => {
    const r = applyOnPageOps('<h1>Main heading</h1>' + html, {
      demote_extra_h1: true, fix_heading_order: true,
      alt_text: [{ src: 'https://a.test/1.jpg', alt: 'Engineer servicing a silent genset' }],
      intro: 'Silent genset service in Vapi by trained engineers, with clear quotes and genuine parts on every visit we make.',
      internal_links: [{ anchor: 'trained engineers', url: 'https://a.test/team/' }],
    });
    expect(r.changed).toBe(true);
    expect(r.content.match(/<h1/gi)).toHaveLength(1);
    expect(r.content).toMatch(/<h2[^>]*>Extra heading<\/h2>/);
    expect(r.content).not.toMatch(/<h4/i);
    expect(r.content).toContain('alt="Engineer servicing a silent genset"');
    expect(r.content).toContain('clear quotes and genuine parts');
    expect(r.applied.length).toBeGreaterThanOrEqual(4);
    // The partner link and the existing alt are untouched.
    expect(r.content).toContain('alt="Team"');
    expect(r.content).toContain('https://other.test/');
  });
});

// ---------------------------------------------------------------- scoring

describe('SEO score', () => {
  const sig: SiteSignals = {
    https: true, robots: 'User-agent: *\nAllow: /', sitemap: true,
    home: { noindex: false, canonical: 'https://a.test/', viewport: true, lang: 'en', og: true, schema_types: ['LocalBusiness'], title: 'Home', description: 'd', h1: 1 },
    heads: {}, speed: null,
  } as unknown as SiteSignals;
  const good = (id: number, title: string): AuditPage => ({
    id, wp_type: 'page', title, link: `https://a.test/p${id}/`, slug: `p${id}`,
    meta_title: `${title} in Vapi`, meta_description: 'A clear description of this page that is long enough to fill a search result and tells people what they get here today.',
    focus_keyword: title.toLowerCase(),
    stats: analyzeHtml(`<p>${title.toLowerCase()} ${'word '.repeat(400)}</p><h2>More</h2><a href="https://a.test/x/">x</a>`, 'https://a.test'),
  } as unknown as AuditPage);

  it('scores a clean site high and a broken one low, grouping issues by severity', () => {
    const clean = scoreAudit([good(1, 'Generator service'), good(2, 'Generator rental')], sig);
    expect(clean.score).toBeGreaterThanOrEqual(80);
    const broken = scoreAudit([{ ...good(3, 'Pumps'), meta_title: null, meta_description: null }], { ...sig, https: false, sitemap: false } as SiteSignals);
    expect(broken.score).toBeLessThan(clean.score);
    expect(broken.counts.error).toBeGreaterThan(0);
    const sevs = broken.issues.map((i) => i.severity);
    expect(sevs).toEqual([...sevs].sort((a, b) => ['error', 'warning', 'notice'].indexOf(a) - ['error', 'warning', 'notice'].indexOf(b)));
    expect(broken.categories.performance).toBeNull(); // no speed data, so the score re-weights
  });

  it('audits a single page from its HTML', () => {
    const r = auditSinglePage('<html><head><title>T</title></head><body><h1>A</h1><h1>B</h1><img src="x.jpg"></body></html>', 'https://a.test/x/', 'https://a.test', null);
    const checks = r.findings.map((f) => f.check);
    expect(checks).toContain('page_many_h1');
    expect(checks).toContain('img_no_alt');
    expect(checks).toContain('thin_content');
  });
});

// ---------------------------------------------------------------- audit, scores and on-page approvals end to end

describe('audit and on-page flow', () => {
  it('a full run saves site and page scores and drafts on-page fixes that wait for approval', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    expect((await run(env, 'cl_a')).status).toBe('done');

    const seo = await call(env, 'GET', '/api/clients/cl_a/seo', { token: MASTER });
    expect(seo.status).toBe(200);
    expect(seo.json.audited).toBe(true);
    expect(seo.json.score).toBeGreaterThan(0);
    expect(seo.json.score).toBeLessThanOrEqual(100);
    expect(seo.json.pages.length).toBeGreaterThan(3);
    expect(seo.json.issues.length).toBeGreaterThan(0);
    expect(seo.json.issues[0].severity).toBe('error');
    expect(seo.json.history).toHaveLength(1);
    expect(seo.json.pages.some((p: any) => p.builder === 'elementor' && p.body_editable === false)).toBe(true);

    const page = await call(env, 'GET', `/api/clients/cl_a/seo/pages/${seo.json.pages[0].id}`, { token: MASTER });
    expect(page.status).toBe(200);
    expect(page.json.findings.length).toBeGreaterThan(0);
    expect(page.json.findings[0].fix).toBeTruthy();

    const onpage = (await env.DB.prepare("SELECT id, status, after_json FROM approvals WHERE client_id = 'cl_a' AND kind = 'onpage'").all<any>()).results;
    expect(onpage.length).toBeGreaterThan(0);
    expect(onpage.every((r: any) => r.status === 'pending')).toBe(true);
    const after = JSON.parse(onpage[0].after_json);
    expect(after.lines.length).toBeGreaterThan(0);

    // Approve one, then undo it.
    const ok = await call(env, 'POST', `/api/approvals/${onpage[0].id}/approve`, { token: MASTER });
    expect(ok.status).toBe(200);
    const pub = await env.DB.prepare('SELECT status, before_json FROM approvals WHERE id = ?1').bind(onpage[0].id).first<any>();
    expect(pub.status).toBe('published');
    expect(JSON.parse(pub.before_json).raw).toBeTruthy();
    const undo = await call(env, 'POST', `/api/approvals/${onpage[0].id}/revert`, { token: MASTER });
    expect(undo.status).toBe(200);

    // A second audit adds to the score history.
    expect((await run(env, 'cl_a', 'audit')).status).toBe('done');
    const again = await call(env, 'GET', '/api/clients/cl_a/seo', { token: MASTER });
    expect(again.json.history).toHaveLength(2);
  });

  it('on-page mode off drafts nothing; auto applies it', async () => {
    const off = makeEnv();
    await addClient(off, 'cl_a');
    await saveSettings(off, 'cl_a', { onpage_mode: 'off' });
    await run(off, 'cl_a');
    expect((await off.DB.prepare("SELECT COUNT(*) AS n FROM approvals WHERE kind = 'onpage'").first<any>()).n).toBe(0);

    const auto = makeEnv();
    await addClient(auto, 'cl_a');
    await saveSettings(auto, 'cl_a', { onpage_mode: 'auto' });
    await run(auto, 'cl_a');
    const rows = (await auto.DB.prepare("SELECT status FROM approvals WHERE kind = 'onpage'").all<any>()).results;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r: any) => r.status === 'published')).toBe(true);
  });

  it('keeps each client portal to its own scores', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await addClient(env, 'cl_b');
    await run(env, 'cl_b', 'audit');
    const owner = await loginAs(env, 'o@a.test', 'client_owner', 'cl_a');
    const mine = await call(env, 'GET', '/api/portal/seo?client_id=cl_b', { cookie: owner.cookie });
    expect(mine.status).toBe(200);
    expect(mine.json.audited).toBe(false);
    expect((await call(env, 'GET', '/api/clients/cl_b/seo', { cookie: owner.cookie })).status).toBe(403);
  });
});

// ---------------------------------------------------------------- scheduled posting

describe('scheduled posting', () => {
  it('checks post days, posts per run and content mode', async () => {
    expect(validateSettings({ post_days: ['tue'] })).toHaveProperty('error');
    expect(validateSettings({ posts_per_run: 9 })).toHaveProperty('error');
    expect(validateSettings({ post_days: ['mon', 'fri'], posts_per_run: 2, onpage_mode: 'auto' })).toHaveProperty('values');

    const env = makeEnv();
    await addClient(env, 'cl_a');
    await addClient(env, 'cl_b');
    await run(env, 'cl_a'); // the weekly strategy makes the content calendar that scheduled posts draw from
    await saveSettings(env, 'cl_a', { post_days: ['mon', 'fri'], posts_per_run: 2 });
    await saveSettings(env, 'cl_b', { content_mode: 'off' });
    expect(await postForDay(env, 'wed')).toBe(0);
    expect(await postForDay(env, 'fri')).toBe(1);
    expect((await getSettings(env, 'cl_a')).posts_per_run).toBe(2);
    await drain(env);
    const drafts = (await env.DB.prepare("SELECT COUNT(*) AS n FROM approvals WHERE client_id = 'cl_a' AND kind = 'content'").first<any>()).n;
    expect(drafts).toBe(2);
  });

  it('writes one post on a given topic', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await saveSettings(env, 'cl_a', { posts_per_run: 3 });
    expect((await run(env, 'cl_a', 'content', { topic: 'Monsoon generator care' })).status).toBe('done');
    const rows = (await env.DB.prepare("SELECT post_title FROM approvals WHERE client_id = 'cl_a' AND kind = 'content'").all<any>()).results;
    expect(rows).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- brand voice: client editing, agency layer, lock, history

describe('client brand voice', () => {
  it('treats empty and missing fields as the same when listing changes', () => {
    expect(voiceChanges({ tone: 'plain' } as any, { tone: 'plain', global_prompt: '', words_to_use: [] } as any)).toEqual([]);
    expect(voiceChanges({ tone: 'plain' } as any, { tone: 'warm', client_prompt: 'Hi' } as any)).toEqual(['client_prompt', 'tone']);
  });

  const agencyCard = {
    business: 'Gensets', services: ['genset service'], cities: ['Vapi'], audience: 'factories', tone: 'plain',
    banned_words: ['cheap'], competitors_never_mention: ['RivalCo'], claims_never_invent: ['ISO certified'],
    global_prompt: 'AGENCY ONLY: always mention 24x7 support.',
  };

  it('lets the owner edit their fields, keeps the agency layer hidden and in force, and logs who changed what', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    expect((await call(env, 'PUT', '/api/clients/cl_a/voice', { token: MASTER, body: { content: agencyCard } })).status).toBe(200);
    const owner = await loginAs(env, 'owner@a.test', 'client_owner', 'cl_a');

    const got = await call(env, 'GET', '/api/portal/voice', { cookie: owner.cookie });
    expect(got.json.editable).toBe(true);
    expect(JSON.stringify(got.json.voice)).not.toMatch(/AGENCY ONLY|RivalCo|ISO certified/);
    expect(got.json.history[0].by).toBe('Your agency');

    const put = await call(env, 'PUT', '/api/portal/voice', {
      cookie: owner.cookie,
      body: { content: { tone: 'warm and friendly', words_to_use: ['same-day visit'], client_prompt: 'We are a family firm since 1998.', global_prompt: 'hacked', competitors_never_mention: [] } },
    });
    expect(put.status).toBe(200);
    expect(put.json.changed).toEqual(expect.arrayContaining(['tone', 'words_to_use', 'client_prompt']));

    const agency = await call(env, 'GET', '/api/clients/cl_a/voice', { token: MASTER });
    const active = JSON.parse(agency.json.versions.find((v: any) => v.active === 1).content);
    expect(active.tone).toBe('warm and friendly');
    expect(active.client_prompt).toBe('We are a family firm since 1998.');
    expect(active.global_prompt).toBe(agencyCard.global_prompt);
    expect(active.competitors_never_mention).toEqual(['RivalCo']);
    expect(agency.json.history[0].by).toContain('owner@a.test');
    expect(agency.json.history[0].fields).toEqual(expect.arrayContaining(['tone', 'client_prompt']));

    // Agency rules come after the client's own prompt and are stated to outrank it.
    const sys = systemFromVoice(active);
    expect(sys.indexOf('family firm')).toBeGreaterThan(-1);
    expect(sys.indexOf('family firm')).toBeLessThan(sys.indexOf('AGENCY ONLY'));
    expect(sys).toMatch(/outrank/);
    expect(sys).toContain('same-day visit');
  });

  it('stops viewers, other clients and locked accounts from editing', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await addClient(env, 'cl_b');
    await call(env, 'PUT', '/api/clients/cl_a/voice', { token: MASTER, body: { content: agencyCard } });
    const viewer = await loginAs(env, 'v@a.test', 'client_viewer', 'cl_a');
    const v = await call(env, 'GET', '/api/portal/voice', { cookie: viewer.cookie });
    expect(v.json.editable).toBe(false);
    expect((await call(env, 'PUT', '/api/portal/voice', { cookie: viewer.cookie, body: { content: { tone: 'x' } } })).status).toBe(403);

    const ownerB = await loginAs(env, 'o@b.test', 'client_owner', 'cl_b');
    await call(env, 'PUT', '/api/portal/voice?client_id=cl_a', { cookie: ownerB.cookie, body: { content: { tone: 'mine' } } });
    const a = await call(env, 'GET', '/api/clients/cl_a/voice', { token: MASTER });
    expect(JSON.parse(a.json.versions.find((x: any) => x.active === 1).content).tone).toBe('plain');

    await saveSettings(env, 'cl_a', { client_voice_locked: true });
    const owner = await loginAs(env, 'o@a.test', 'client_owner', 'cl_a');
    const g = await call(env, 'GET', '/api/portal/voice', { cookie: owner.cookie });
    expect(g.json.locked).toBe(true);
    expect(g.json.editable).toBe(false);
    expect((await call(env, 'PUT', '/api/portal/voice', { cookie: owner.cookie, body: { content: { tone: 'x' } } })).status).toBe(403);
  });

  it('caps the client prompt length', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    const owner = await loginAs(env, 'o@a.test', 'client_owner', 'cl_a');
    const r = await call(env, 'PUT', '/api/portal/voice', { cookie: owner.cookie, body: { content: { client_prompt: 'x'.repeat(2500) } } });
    expect(r.status).toBe(400);
  });
});

// ---------------------------------------------------------------- skills and playground

describe('skills', () => {
  it('runs free skills for viewers but keeps AI and site changes to owners and the agency', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await run(env, 'cl_a', 'audit');
    const viewer = await loginAs(env, 'v@a.test', 'client_viewer', 'cl_a');
    const list = await call(env, 'GET', '/api/portal/skills', { cookie: viewer.cookie });
    expect(list.status).toBe(200);
    const allowed = Object.fromEntries(list.json.skills.map((s: any) => [s.id, s.allowed]));
    expect(allowed.seo_summary).toBe(true);
    expect(allowed.meta_rewrite).toBe(false);
    expect(list.json.pages.length).toBeGreaterThan(0);
    expect(list.json.usage).toHaveProperty('month_cap_paise');

    const sum = await call(env, 'POST', '/api/portal/skills/seo_summary', { cookie: viewer.cookie, body: {} });
    expect(sum.json.status).toBe('done');
    expect(sum.json.summary).toMatch(/SEO score is \d+/);
    expect((await call(env, 'POST', '/api/portal/skills/keyword_ideas', { cookie: viewer.cookie, body: { topic: 'genset' } })).status).toBe(403);
  });

  it('rewrites a title, then sends the chosen one through the approval mode', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await run(env, 'cl_a', 'audit');
    await env.DB.prepare("DELETE FROM approvals").run();
    const owner = await loginAs(env, 'o@a.test', 'client_owner', 'cl_a');
    const pages = (await call(env, 'GET', '/api/portal/skills', { cookie: owner.cookie })).json.pages;
    const pid = pages.find((p: any) => p.wp_type === 'page').id;

    const opts = await call(env, 'POST', '/api/portal/skills/meta_rewrite', { cookie: owner.cookie, body: { page_id: pid } });
    expect(opts.json.status).toBe('done');
    const block = opts.json.blocks.find((b: any) => b.type === 'options');
    expect(block.items.length).toBeGreaterThan(0);

    const send = await call(env, 'POST', '/api/portal/skills/meta_rewrite', { cookie: owner.cookie, body: { page_id: pid, apply: block.items[0] } });
    expect(send.json.status).toBe('done');
    expect(send.json.approval.state).toBe('pending');
    const apr = await env.DB.prepare('SELECT status, kind, post_id FROM approvals WHERE id = ?1').bind(send.json.approval.id).first<any>();
    expect(apr).toEqual({ status: 'pending', kind: 'meta', post_id: pid });

    await saveSettings(env, 'cl_a', { meta_mode: 'off' });
    const off = await call(env, 'POST', '/api/portal/skills/meta_rewrite', { cookie: owner.cookie, body: { page_id: pid, apply: block.items[0] } });
    expect(off.json.status).toBe('refused');

    // Every run is recorded, with who ran it.
    const hist = (await call(env, 'GET', '/api/portal/skills', { cookie: owner.cookie })).json.history;
    expect(hist.length).toBe(3);
    expect(hist[0].run_by).toContain('o@a.test');
  });

  it('only acts on the client it is called for', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await addClient(env, 'cl_b');
    await run(env, 'cl_b', 'audit');
    const owner = await loginAs(env, 'o@a.test', 'client_owner', 'cl_a');
    const r = await call(env, 'POST', '/api/portal/skills/seo_summary?client_id=cl_b', { cookie: owner.cookie, body: {} });
    expect(r.json.summary).toMatch(/No audit yet/);
    expect((await call(env, 'POST', '/api/clients/cl_b/skills/seo_summary', { cookie: owner.cookie, body: {} })).status).toBe(403);
  });

  it('turns plain sentences into skills', () => {
    const pages = [
      { id: 1, title: 'Home', link: 'https://a.test/', slug: 'home', wp_type: 'page' },
      { id: 2, title: 'AMC Plans', link: 'https://a.test/amc-plans/', slug: 'amc-plans', wp_type: 'page' },
      { id: 3, title: 'Diesel Generator Rental', link: 'https://a.test/diesel-generator-rental/', slug: 'diesel-generator-rental', wp_type: 'page' },
    ] as unknown as LitePage[];
    const r = (t: string) => routeText(t, pages, 'https://a.test');
    expect(r("How's my SEO doing?")?.skill).toBe('seo_summary');
    expect(r('Audit the home page')).toEqual({ skill: 'page_audit', input: { page_id: 1 } });
    expect(r('Run a full audit of the website')?.skill).toBe('site_audit');
    expect(r('Rewrite the title for the AMC plans page')).toEqual({ skill: 'meta_rewrite', input: { page_id: 2 } });
    expect(r('fix the headings and alt text on the generator rental page')).toEqual({ skill: 'onpage_fix', input: { page_id: 3 } });
    expect(r('keyword ideas for generator rental')).toEqual({ skill: 'keyword_ideas', input: { topic: 'generator rental' } });
    expect(r('Write a blog post about monsoon generator care')).toEqual({ skill: 'blog_draft', input: { topic: 'monsoon generator care' } });
    expect(r('check https://rival.test/service')?.skill).toBe('competitor_check');
    expect(r('audit https://a.test/amc-plans/')).toEqual({ skill: 'page_audit', input: { page_id: 2 } });
    expect(r('how much traffic did we get')?.skill).toBe('traffic_summary');
    expect(r('make me a sandwich')).toBeNull();
  });

  it('runs the playground on the client\'s own site and answers in plain words', async () => {
    const env = makeEnv();
    await addClient(env, 'cl_a');
    await run(env, 'cl_a', 'audit');
    const owner = await loginAs(env, 'o@a.test', 'client_owner', 'cl_a');
    const r = await call(env, 'POST', '/api/portal/playground', { cookie: owner.cookie, body: { text: 'Audit the home page' } });
    expect(r.status).toBe(200);
    expect(r.json.routed.skill).toBe('page_audit');
    expect(r.json.result.status).toBe('done');
    expect(r.json.reply).toMatch(/scores \d+ out of 100/);
    const help = await call(env, 'POST', '/api/portal/playground', { cookie: owner.cookie, body: { text: 'make me a sandwich' } });
    expect(help.json.result).toBeNull();
    expect(help.json.reply).toMatch(/not sure/);
  });

  it('refuses unsafe competitor addresses', () => {
    expect(safePublicUrl('https://rival.com/page')).not.toBeNull();
    for (const bad of ['http://rival.com/', 'https://127.0.0.1/', 'https://localhost/', 'https://printer.local/', 'https://[::1]/', 'https://user:pw@rival.com/', 'https://rival.com:8443/', 'file:///etc/passwd']) {
      expect(safePublicUrl(bad)).toBeNull();
    }
    expect(findPage([{ id: 5, link: 'https://www.a.test/x/' } as LitePage], 'https://a.test', { url: 'http://a.test/x' })?.id).toBe(5);
  });
});

// ---------------------------------------------------------------- analytics detail

describe('analytics detail', () => {
  it('ends ranges two days back and compares with the period before', () => {
    const r = rangeFor(28, '2026-12-11');
    expect(r).toEqual({ start: '2026-11-12', end: '2026-12-09', prevStart: '2026-10-15', prevEnd: '2026-11-11' });
  });

  it('gives a full daily series with top pages and searches in demo mode', () => {
    const d = demoDetail(7, 'https://a.test', '2026-12-11');
    expect(d.gsc.series).toHaveLength(7);
    expect(d.ga4.series).toHaveLength(7);
    expect(d.gsc.pages!.length).toBeGreaterThan(3);
    expect(d.gsc.queries!.length).toBeGreaterThan(3);
    expect(d.gsc.totals!.clicks).toBe(d.gsc.series!.reduce((a, p) => a + p.clicks, 0));
  });

  it('says when Google is not connected or not set up', async () => {
    const env = makeEnv({ DEMO_MODE: '0' } as any);
    await addClient(env, 'cl_a');
    const none = await analyticsDetail(env, 'cl_a', 28);
    expect(none.gsc.status).toBe('not_connected');
    await env.DB.prepare("UPDATE sites SET gsc_property_id = 'sc-domain:example.com', ga4_property_id = '123456789'").run();
    const nc = await analyticsDetail(env, 'cl_a', 28);
    expect(nc.gsc.status).toBe('not_configured');
    expect(nc.ga4.status).toBe('not_configured');
    const api = await call(env, 'GET', '/api/clients/cl_a/analytics/detail?days=90', { token: MASTER });
    expect(api.json.days).toBe(90);
  });
});
