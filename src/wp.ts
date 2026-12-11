// WordPress REST API connector.
// Rules from the blueprint:
//  - App password auth only (Basic), scoped Editor user, encrypted at rest in D1
//  - Read-before-write, write, then VERIFY — never retry a WP write blind
//  - Meta goes through Rank Math fields + a re-save to clear Rank Math's cache
//  - DEMO_MODE=1 (or *.demo. host) → fixtures so local dev needs no real site

import type { Env } from './types';

export interface WpSite { url: string; username: string; appPassword: string }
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
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
    .replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isDemo(env: Env, url: string): boolean {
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
      const m = r.meta ?? {};
      out.push({
        id: r.id,
        wp_type: wp_type === 'pages' ? 'page' : 'post',

        title: r.title?.rendered ? stripHtml(r.title.rendered) : '',
        link: r.link ?? '',
        slug: r.slug ?? '',
        excerpt: stripHtml(r.excerpt?.rendered ?? ''),
        content: stripHtml(r.content?.rendered ?? ''),
        modified: r.modified ?? '',
        meta_title: m['rank_math_title'] ?? m['_rank_math_title'] ?? null,
        meta_description: m['rank_math_description'] ?? m['_rank_math_description'] ?? null,
        focus_keyword: m['rank_math_focus_keyword'] ?? m['_rank_math_focus_keyword'] ?? null,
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

/** Apply Rank Math meta, then re-save to flush RM cache, then VERIFY (never retry blind). */
export async function applyMeta(env: Env, site: WpSite, postId: number, wpType: 'page' | 'post', meta: MetaToApply): Promise<{ applied: boolean; verified: boolean; before: { title: string | null; description: string | null } }> {
  if (isDemo(env, site.url)) {
    return { applied: true, verified: true, before: { title: 'Home', description: null } };
  }
  const base = `/wp-json/wp/v2/${wpType}/${postId}`;
  const beforeRes = await wpFetch(site, `${base}?context=edit`);
  if (!beforeRes.ok) throw new Error(`WP read before write failed: ${beforeRes.status}`);
  const beforeBody = await beforeRes.json<any>();
  const bm = beforeBody.meta ?? {};
  const before = {
    title: bm['rank_math_title'] ?? bm['_rank_math_title'] ?? null,
    description: bm['rank_math_description'] ?? bm['_rank_math_description'] ?? null,
  };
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
  const after = await (await wpFetch(site, `${base}?context=edit`)).json<any>();
  const am = after.meta ?? {};
  const gotTitle = am['rank_math_title'] ?? am['_rank_math_title'] ?? null;
  const gotDesc = am['rank_math_description'] ?? am['_rank_math_description'] ?? null;
  return { applied: true, verified: gotTitle === meta.title && gotDesc === meta.description, before };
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
function demoPages(): WpPage[] {
  const P = (id: number, wp_type: 'page' | 'post', title: string, slug: string, extract: string, mt: string | null, md: string | null, fk: string | null): WpPage => ({
    id, wp_type, title, link: `https://demo.wp.local/${slug}/`, slug,
    excerpt: extract, content: `${extract} We serve Vapi, Valsad and nearby areas. <img src="garage.jpg"> <img src="team.jpg">`,
    modified: '2026-11-20T10:00:00', meta_title: mt, meta_description: md, focus_keyword: fk,
  });
  return [
    P(101, 'page', 'Home', 'home', 'WeExalate client — silent genset sales, service and repair.', null, null, null),
    P(102, 'page', 'About Us', 'about', 'Family-run since 1998. Authorised dealers and trained technicians.', 'About Us | WeExalate client', null, null),
    P(103, 'page', 'Services', 'services', 'Sales, installation, amc and repair for all major brands.', null, null, null),
    P(104, 'page', 'Silent Genset Service', 'silent-genset-service', 'Periodic service, load testing and AMC for silent DG sets.', 'Silent Genset Service', 'We do silent genset service. Call us.', null),
    P(105, 'page', 'Generator Repair', 'generator-repair', 'On-site diagnosis and repair for diesel generators.', 'Generator Repair in Vapi', 'Fast generator repair in Vapi and Valsad with genuine spare parts.', 'generator repair vapi'),
    P(106, 'page', 'Services', 'services-2', 'Duplicate services page — should be merged or redirected.', null, null, null),
    P(107, 'page', 'DG Set Sales', 'dg-set-sales', 'New DG sets from 5 kVA to 250 kVA with installation.', null, null, null),
    P(108, 'page', 'AMC Plans', 'amc-plans', 'Annual maintenance contracts for housing societies and factories.', null, null, null),
    P(109, 'post', 'How often should a genset be serviced?', 'genset-service-frequency', 'A short guide to service intervals for DG sets.', null, null, null),
    P(110, 'post', 'Choosing the right kVA rating', 'choosing-kva-rating', 'How to size a generator for your load.', 'Choosing the right kVA rating for your generator', 'Buying guide for kVA ratings with a simple load table.', 'kva rating generator'),
  ];
}
