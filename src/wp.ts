// WordPress REST API connector.
// Rules from the blueprint:
//  - App password auth only (Basic), scoped Editor user, encrypted at rest in D1
//  - Read-before-write, write, then VERIFY — never retry a WP write blind
//  - Meta goes through the site's SEO plugin:
//      Rank Math → its post meta (exposed by our mu-plugin) + a re-save to clear its cache
//      AIOSEO (free or paid) → the aioseo_meta_data REST field AIOSEO adds itself
//  - DEMO_MODE=1 (or *.demo. host) → fixtures so local dev needs no real site

import type { Env } from './types';

export type SeoPlugin = 'rank_math' | 'aioseo';
export interface WpSite { url: string; username: string; appPassword: string; seo?: SeoPlugin }

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** Reads title, description and focus keyword from a /wp/v2 item for the given SEO plugin. Exported for tests. */
export function readSeo(item: any, plugin: SeoPlugin): { title: string | null; description: string | null; focus_keyword: string | null } {
  if (plugin === 'aioseo') {
    const a = item?.aioseo_meta_data ?? {};
    let kw: unknown = a.keyphrases?.focus?.keyphrase;
    if (kw === undefined && typeof a.keyphrases === 'string') {
      try { kw = JSON.parse(a.keyphrases)?.focus?.keyphrase; } catch { kw = undefined; }
    }
    return { title: str(a.title), description: str(a.description), focus_keyword: str(kw) };
  }
  const m = item?.meta ?? {};
  return {
    title: str(m['rank_math_title'] ?? m['_rank_math_title']),
    description: str(m['rank_math_description'] ?? m['_rank_math_description']),
    focus_keyword: str(m['rank_math_focus_keyword'] ?? m['_rank_math_focus_keyword']),
  };
}
export interface WpPage {
  id: number;
  wp_type: 'page' | 'post';
  title: string;
  link: string;
  slug: string;
  excerpt: string;
  content: string;
  modified: string;
  meta_title: string | null;
  meta_description: string | null;
  focus_keyword: string | null;
  /** Rendered body HTML (for the audit). Not stored in the audit artifact. */
  html?: string;
  /** Raw body as saved in WordPress (for on-page edits). Not stored in the audit artifact. */
  raw?: string;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
    .replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isDemo(env: Env, url: string): boolean {
  return env.DEMO_MODE === '1' || /\.demo\./i.test(url) || url.includes('demo.wp.local');
}

function authHeader(site: WpSite): string {
  return 'Basic ' + btoa(`${site.username}:${site.appPassword}`);
}

async function wpFetch(site: WpSite, path: string, init?: RequestInit): Promise<Response> {
  const url = site.url.replace(/\/$/, '') + path;
  const res = await fetch(url, {
    ...init,
    headers: { authorization: authHeader(site), 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  return res;
}

/** Pull published posts + pages with their Rank Math meta (context=edit). */
export async function listContent(env: Env, site: WpSite): Promise<WpPage[]> {
  if (isDemo(env, site.url)) return demoPages();
  const out: WpPage[] = [];
  for (const wp_type of ['pages', 'posts'] as const) {
    const res = await wpFetch(site, `/wp-json/wp/v2/${wp_type}?per_page=100&status=publish&context=edit`);
    if (!res.ok) throw new Error(`WP ${wp_type} list failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    const rows = await res.json<any[]>();
    for (const r of rows ?? []) {
      const seo = readSeo(r, site.seo ?? 'rank_math');
      out.push({
        id: r.id,
        wp_type: wp_type === 'pages' ? 'page' : 'post',

        title: r.title?.rendered ? stripHtml(r.title.rendered) : '',
        link: r.link ?? '',
        slug: r.slug ?? '',
        excerpt: stripHtml(r.excerpt?.rendered ?? ''),
        content: stripHtml(r.content?.rendered ?? ''),
        html: String(r.content?.rendered ?? '').slice(0, 200_000),
        raw: String(r.content?.raw ?? r.content?.rendered ?? '').slice(0, 200_000),
        modified: r.modified ?? '',
        meta_title: seo.title,
        meta_description: seo.description,
        focus_keyword: seo.focus_keyword,
      });
    }
  }
  return out;
}

/** Create a WordPress DRAFT post (Content Agent). Drafts, never live. */
export async function createDraftPost(env: Env, site: WpSite, input: { title: string; content: string; excerpt?: string }): Promise<number> {
  if (isDemo(env, site.url)) return 9000 + Math.floor(Math.random() * 999);
  const res = await wpFetch(site, '/wp-json/wp/v2/posts', {
    method: 'POST',
    body: JSON.stringify({ title: input.title, content: input.content, excerpt: input.excerpt ?? '', status: 'draft' }),
  });
  if (!res.ok) throw new Error(`WP create draft failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const body = await res.json<any>();
  return body.id;
}

export interface MetaToApply { title: string; description: string; focus_keyword?: string }

/** Apply the SEO title + description, then VERIFY by reading it back (never retry blind).
 * Rank Math: write its meta (focus keyword too) and re-save the post to flush its cache.
 * AIOSEO: write aioseo_meta_data; the focus keyphrase stays in the app (AIOSEO's API doesn't document it). */
export async function applyMeta(env: Env, site: WpSite, postId: number, wpType: 'page' | 'post', meta: MetaToApply): Promise<{ applied: boolean; verified: boolean; before: { title: string | null; description: string | null } }> {
  if (isDemo(env, site.url)) {
    return { applied: true, verified: true, before: { title: 'Home', description: null } };
  }
  const plugin = site.seo ?? 'rank_math';
  const base = `/wp-json/wp/v2/${wpType === 'post' ? 'posts' : 'pages'}/${postId}`;
  const beforeRes = await wpFetch(site, `${base}?context=edit`);
  if (!beforeRes.ok) throw new Error(`WP read before write failed: ${beforeRes.status}`);
  const beforeBody = await beforeRes.json<any>();
  if (plugin === 'aioseo' && beforeBody.aioseo_meta_data === undefined) {
    throw new Error('AIOSEO fields are not available on this site (is All in One SEO active, and can this WordPress user edit SEO settings?)');
  }
  const b = readSeo(beforeBody, plugin);
  const before = { title: b.title, description: b.description };

  if (plugin === 'aioseo') {
    const write = await wpFetch(site, base, {
      method: 'POST',
      body: JSON.stringify({ aioseo_meta_data: { title: meta.title, description: meta.description } }),
    });
    if (!write.ok) throw new Error(`AIOSEO write failed: ${write.status} ${(await write.text()).slice(0, 200)}`);
  } else {
    const writeBody = (prefix: string) => JSON.stringify({
      meta: {
        [`${prefix}rank_math_title`]: meta.title,
        [`${prefix}rank_math_description`]: meta.description,
        ...(meta.focus_keyword ? { [`${prefix}rank_math_focus_keyword`]: meta.focus_keyword } : {}),
      },
    });
    let write = await wpFetch(site, base, { method: 'POST', body: writeBody('') });
    if (!write.ok) write = await wpFetch(site, base, { method: 'POST', body: writeBody('_') });
    if (!write.ok) throw new Error(`WP meta write failed: ${write.status} ${(await write.text()).slice(0, 200)}`);
    const resave = await wpFetch(site, base, {
      method: 'POST',
      body: JSON.stringify({ content: beforeBody.content?.raw ?? beforeBody.content?.rendered ?? '' }),
    });
    if (!resave.ok) throw new Error(`WP re-save failed: ${resave.status}`);
  }
  const after = readSeo(await (await wpFetch(site, `${base}?context=edit`)).json<any>(), plugin);
  return { applied: true, verified: after.title === meta.title && after.description === meta.description, before };
}

/** Read one page or post's raw body and title (context=edit). */
export async function getPageRaw(env: Env, site: WpSite, postId: number, wpType: 'page' | 'post'): Promise<{ raw: string; title: string; rendered: string; link: string }> {
  if (isDemo(env, site.url)) {
    const p = demoPages().find((x) => x.id === postId);
    if (!p) throw new Error('page not found');
    return { raw: p.raw ?? '', title: p.title, rendered: p.html ?? '', link: p.link };
  }
  const res = await wpFetch(site, `/wp-json/wp/v2/${wpType === 'post' ? 'posts' : 'pages'}/${postId}?context=edit`);
  if (!res.ok) throw new Error(`WP read failed: ${res.status}`);
  const b = await res.json<any>();
  return { raw: String(b.content?.raw ?? ''), title: String(b.title?.raw ?? stripHtml(b.title?.rendered ?? '')), rendered: String(b.content?.rendered ?? ''), link: String(b.link ?? '') };
}

/** Write a page's title and/or raw body, then VERIFY by reading it back. Never retries blind. */
export async function writePage(env: Env, site: WpSite, postId: number, wpType: 'page' | 'post', patch: { title?: string; content?: string }): Promise<{ verified: boolean }> {
  if (isDemo(env, site.url)) return { verified: true };
  const base = `/wp-json/wp/v2/${wpType === 'post' ? 'posts' : 'pages'}/${postId}`;
  const body: Record<string, string> = {};
  if (patch.title !== undefined) body.title = patch.title;
  if (patch.content !== undefined) body.content = patch.content;
  if (!Object.keys(body).length) return { verified: true };
  const res = await wpFetch(site, base, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`WP page write failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const check = await (await wpFetch(site, `${base}?context=edit`)).json<any>();
  const okTitle = patch.title === undefined || String(check.title?.raw ?? '') === patch.title;
  const okBody = patch.content === undefined || String(check.content?.raw ?? '') === patch.content;
  return { verified: okTitle && okBody };
}

/** Which SEO plugin is active, from the REST namespaces the site advertises. null when neither is found. */
export async function detectSeoPlugin(env: Env, site: WpSite): Promise<{ plugin: SeoPlugin | null; detail: string }> {
  if (isDemo(env, site.url)) return { plugin: 'rank_math', detail: 'demo mode' };
  const res = await wpFetch(site, '/wp-json/');
  if (!res.ok) return { plugin: null, detail: `HTTP ${res.status}` };
  const body = await res.json<any>().catch(() => null);
  const ns: string[] = Array.isArray(body?.namespaces) ? body.namespaces : [];
  return pickSeoPlugin(ns);
}

/** Exported for tests. */
export function pickSeoPlugin(namespaces: string[]): { plugin: SeoPlugin | null; detail: string } {
  const rm = namespaces.some((n) => n.startsWith('rankmath/'));
  const aio = namespaces.some((n) => n.startsWith('aioseo/'));
  if (rm && aio) return { plugin: 'rank_math', detail: 'both Rank Math and AIOSEO are active; using Rank Math (change it in Automation settings)' };
  if (rm) return { plugin: 'rank_math', detail: 'Rank Math found' };
  if (aio) return { plugin: 'aioseo', detail: 'All in One SEO found' };
  return { plugin: null, detail: 'no supported SEO plugin found (Rank Math or All in One SEO)' };
}

/** Publish an approved draft post. */
export async function publishPost(env: Env, site: WpSite, postId: number): Promise<boolean> {
  if (isDemo(env, site.url)) return true;
  const res = await wpFetch(site, `/wp-json/wp/v2/posts/${postId}`, { method: 'POST', body: JSON.stringify({ status: 'publish' }) });
  if (!res.ok) throw new Error(`WP publish failed: ${res.status}`);
  const body = await res.json<any>();
  return body.status === 'publish';
}

/** Move a post between draft and published (used to undo an auto-published post). */
export async function setPostStatus(env: Env, site: WpSite, postId: number, status: 'draft' | 'publish'): Promise<boolean> {
  if (isDemo(env, site.url)) return true;
  const res = await wpFetch(site, `/wp-json/wp/v2/posts/${postId}`, { method: 'POST', body: JSON.stringify({ status }) });
  if (!res.ok) throw new Error(`WP status change failed: ${res.status}`);
  const body = await res.json<any>();
  return body.status === status;
}

/** Connectivity probe used during onboarding (checks the scoped user actually works). */
export async function probeSite(env: Env, site: WpSite): Promise<{ ok: boolean; detail: string }> {
  if (isDemo(env, site.url)) return { ok: true, detail: 'demo mode (fixtures)' };
  try {
    const res = await wpFetch(site, '/wp-json/wp/v2/users/me?context=edit');
    if (!res.ok) return { ok: false, detail: `HTTP ${res.status}` };
    const me = await res.json<any>();
    return { ok: true, detail: `connected as ${me.name ?? site.username} (${(me.roles ?? []).join(',')})` };
  } catch (e) {
    return { ok: false, detail: String(e).slice(0, 200) };
  }
}

/** Demo fixtures: a believable local-business site with real SEO gaps. */
export function demoPages(): WpPage[] {
  const body = (title: string, extract: string, i: number) => {
    const long = 'We serve Vapi, Valsad and nearby areas with trained technicians, genuine spare parts and clear written quotes before any work starts. ';
    const paras = Array.from({ length: i % 3 === 0 ? 2 : 6 }, () => `<p>${long}</p>`).join('');
    const imgs = i % 2 ? '<img src="https://demo.wp.local/uploads/garage.jpg"><img src="https://demo.wp.local/uploads/team.jpg" alt="">' : '<img src="https://demo.wp.local/uploads/van.jpg" alt="Service van">';
    const h = i === 2 ? `<h1>${title}</h1><h4>Why us</h4>` : i % 2 ? '<h2>What we do</h2><h4>Brands we cover</h4>' : '<h2>What we do</h2>';
    const link = i % 3 === 1 ? '' : '<p>See our <a href="https://demo.wp.local/amc-plans/">AMC plans</a>.</p>';
    return `<!-- wp:paragraph --><p>${extract}</p><!-- /wp:paragraph -->${h}${paras}${imgs}${link}`;
  };
  const P = (id: number, wp_type: 'page' | 'post', title: string, slug: string, extract: string, mt: string | null, md: string | null, fk: string | null, builder = false): WpPage => {
    const html = builder
      ? `<div data-elementor-type="wp-page" class="elementor elementor-${id}"><div class="elementor-widget-container"><h2>${title}</h2><p>${extract}</p><img src="https://demo.wp.local/uploads/hero.jpg"></div></div>`
      : body(title, extract, id % 7);
    return {
      id, wp_type, title, link: `https://demo.wp.local/${slug}/`, slug,
      excerpt: extract, content: stripHtml(html), html, raw: html,
      modified: '2026-11-20T10:00:00', meta_title: mt, meta_description: md, focus_keyword: fk,
    };
  };
  return [
    P(101, 'page', 'Home', 'home', 'WeExalate client: silent genset sales, service and repair.', null, null, null, true),
    P(102, 'page', 'About Us', 'about', 'Family-run since 1998. Authorised dealers and trained technicians.', 'About Us | WeExalate client', null, null),
    P(103, 'page', 'Services', 'services', 'Sales, installation, AMC and repair for all major brands.', null, null, null),
    P(104, 'page', 'Silent Genset Service', 'silent-genset-service', 'Periodic service, load testing and AMC for silent DG sets.', 'Silent Genset Service', 'We do silent genset service. Call us.', 'silent genset service'),
    P(105, 'page', 'Generator Repair', 'generator-repair', 'On-site diagnosis and repair for diesel generators.', 'Generator Repair in Vapi', 'Fast generator repair in Vapi and Valsad with genuine spare parts, same-day visits and a written quote before any work starts.', 'generator repair vapi'),
    P(106, 'page', 'Services', 'services-2', 'Duplicate services page, should be merged or redirected.', null, null, null),
    P(107, 'page', 'DG Set Sales', 'dg-set-sales', 'New DG sets from 5 kVA to 250 kVA with installation.', null, null, null),
    P(108, 'page', 'AMC Plans', 'amc-plans', 'Annual maintenance contracts for housing societies and factories.', null, null, null),
    P(109, 'post', 'How often should a genset be serviced?', 'genset-service-frequency', 'A short guide to service intervals for DG sets.', null, null, null),
    P(110, 'post', 'Choosing the right kVA rating', 'choosing-kva-rating', 'How to size a generator for your load.', 'Choosing the right kVA rating for your generator', 'Buying guide for kVA ratings with a simple load table, so you can size a generator for your home, shop or factory without guessing.', 'kva rating generator'),
  ];
}
