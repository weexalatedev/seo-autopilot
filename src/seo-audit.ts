// SEO audit: the checks, their severity, who can fix each one, and the score.
//
// Modelled on what the common audit tools report (Ahrefs Site Audit, Semrush Site Audit,
// Screaming Frog, Lighthouse): crawlability and indexing, titles and descriptions, headings,
// images, links, content depth and readability, structured data, and Core Web Vitals.
// Each finding says which agent can fix it: the meta agent (title, description), the on-page
// agent (headings, alt text, intro, internal links), the content agent, or a person.
//
// Scores are 0 to 100. A page starts at 100 and loses points per finding (error 20,
// warning 8, notice 3). The site score blends four parts: technical 30%, on-page 35%,
// content 25% and speed 10% (speed is left out, and the rest re-weighted, when it was not measured).

import type { Env } from './types';
import { analyzeHtml, readHead, type HeadSignals, type PageStats } from './onpage';

export type Severity = 'error' | 'warning' | 'notice';
export type Category = 'technical' | 'onpage' | 'content' | 'performance';
export type Fixer = 'meta' | 'onpage' | 'content' | 'manual';

export interface CheckDef { label: string; category: Category; severity: Severity; fixer: Fixer; fix: string }

export const CHECKS: Record<string, CheckDef> = {
  // technical (site)
  not_https: { label: 'Site is not on HTTPS', category: 'technical', severity: 'error', fixer: 'manual', fix: 'Turn on SSL with your host and redirect http to https.' },
  robots_missing: { label: 'No robots.txt file', category: 'technical', severity: 'notice', fixer: 'manual', fix: 'Your SEO plugin can create one (Rank Math: General Settings > Edit robots.txt).' },
  robots_blocks_all: { label: 'robots.txt blocks the whole site', category: 'technical', severity: 'error', fixer: 'manual', fix: 'Remove "Disallow: /" for all bots, and untick "Discourage search engines" in WordPress Settings > Reading.' },
  sitemap_missing: { label: 'No XML sitemap found', category: 'technical', severity: 'warning', fixer: 'manual', fix: 'Turn on the sitemap in your SEO plugin and submit it in Search Console.' },
  home_noindex: { label: 'Home page is hidden from Google (noindex)', category: 'technical', severity: 'error', fixer: 'manual', fix: 'Remove noindex from the home page in your SEO plugin.' },
  home_no_canonical: { label: 'Home page has no canonical link', category: 'technical', severity: 'warning', fixer: 'manual', fix: 'Your SEO plugin adds canonical links once it is set up.' },
  no_viewport: { label: 'No mobile viewport tag', category: 'technical', severity: 'warning', fixer: 'manual', fix: 'Use a mobile-friendly theme; it adds the viewport tag.' },
  no_lang: { label: 'Page language is not set', category: 'technical', severity: 'notice', fixer: 'manual', fix: 'Set the site language in WordPress Settings > General.' },
  no_open_graph: { label: 'No social sharing tags (Open Graph)', category: 'technical', severity: 'notice', fixer: 'manual', fix: 'Turn on Open Graph in your SEO plugin so shared links show a title and image.' },
  no_schema_home: { label: 'No structured data on the home page', category: 'technical', severity: 'notice', fixer: 'manual', fix: 'Add LocalBusiness or Organization schema in your SEO plugin.' },
  // technical (page, from the live page)
  page_noindex: { label: 'Page is hidden from Google (noindex)', category: 'technical', severity: 'error', fixer: 'manual', fix: 'Remove noindex for this page in your SEO plugin, unless hiding it is on purpose.' },
  page_no_canonical: { label: 'No canonical link', category: 'technical', severity: 'warning', fixer: 'manual', fix: 'Your SEO plugin adds canonical links once it is set up.' },
  page_no_schema: { label: 'No structured data (schema)', category: 'technical', severity: 'notice', fixer: 'manual', fix: 'Add a schema type in your SEO plugin (Service, Article, FAQ).' },
  page_no_h1: { label: 'No H1 heading on the page', category: 'onpage', severity: 'error', fixer: 'onpage', fix: 'Give the page one H1 that says what it is about.' },
  page_many_h1: { label: 'More than one H1 heading', category: 'onpage', severity: 'warning', fixer: 'onpage', fix: 'Keep one H1; change the others to H2.' },
  // on-page
  title_missing: { label: 'SEO title is missing', category: 'onpage', severity: 'error', fixer: 'meta', fix: 'Write a title under 60 characters with the main keyword near the start.' },
  title_length: { label: 'SEO title is too short or too long', category: 'onpage', severity: 'warning', fixer: 'meta', fix: 'Aim for 30 to 60 characters.' },
  title_no_keyword: { label: 'Focus keyword is not in the SEO title', category: 'onpage', severity: 'notice', fixer: 'meta', fix: 'Put the focus keyword near the start of the title.' },
  title_duplicate: { label: 'Same SEO title on more than one page', category: 'onpage', severity: 'warning', fixer: 'meta', fix: 'Give each page its own title.' },
  desc_missing: { label: 'Meta description is missing', category: 'onpage', severity: 'error', fixer: 'meta', fix: 'Write 120 to 155 characters with the keyword and a clear next step.' },
  desc_length: { label: 'Meta description is too short or too long', category: 'onpage', severity: 'warning', fixer: 'meta', fix: 'Aim for 120 to 155 characters.' },
  desc_duplicate: { label: 'Same meta description on more than one page', category: 'onpage', severity: 'warning', fixer: 'meta', fix: 'Give each page its own description.' },
  no_focus_keyword: { label: 'No focus keyword set', category: 'onpage', severity: 'notice', fixer: 'meta', fix: 'Pick one main search phrase for the page.' },
  body_many_h1: { label: 'More than one H1 in the page body', category: 'onpage', severity: 'warning', fixer: 'onpage', fix: 'Keep one H1; change the others to H2.' },
  heading_order: { label: 'Heading levels are skipped', category: 'onpage', severity: 'notice', fixer: 'onpage', fix: 'Go H2, then H3, without jumping levels.' },
  img_no_alt: { label: 'Images without alt text', category: 'onpage', severity: 'warning', fixer: 'onpage', fix: 'Describe each image in a few words.' },
  no_internal_links: { label: 'No links to other pages on the site', category: 'onpage', severity: 'notice', fixer: 'onpage', fix: 'Link to two or three related pages.' },
  keyword_not_in_intro: { label: 'Focus keyword is not in the opening paragraph', category: 'onpage', severity: 'notice', fixer: 'onpage', fix: 'Use the keyword once in the first paragraph.' },
  slug_untidy: { label: 'Web address is long or untidy', category: 'onpage', severity: 'notice', fixer: 'manual', fix: 'Keep addresses short, lower case, words joined by hyphens. Changing one needs a redirect.' },
  // content
  thin_content: { label: 'Thin content', category: 'content', severity: 'warning', fixer: 'content', fix: 'Add useful detail: what you do, where, for whom, prices or steps, and questions people ask.' },
  no_subheadings: { label: 'Long page with no subheadings', category: 'content', severity: 'notice', fixer: 'onpage', fix: 'Break the text up with H2 subheadings.' },
  hard_to_read: { label: 'Text is hard to read', category: 'content', severity: 'notice', fixer: 'content', fix: 'Use shorter sentences and everyday words.' },
  // performance (home page, Google PageSpeed)
  speed_poor: { label: 'Slow on mobile (PageSpeed below 50)', category: 'performance', severity: 'error', fixer: 'manual', fix: 'Compress images, use caching, and remove plugins you do not use.' },
  speed_needs_work: { label: 'Mobile speed needs work (PageSpeed 50 to 89)', category: 'performance', severity: 'warning', fixer: 'manual', fix: 'Compress images and turn on page caching.' },
  lcp_slow: { label: 'Main content loads slowly (LCP over 2.5s)', category: 'performance', severity: 'warning', fixer: 'manual', fix: 'Make the top image smaller and preload it.' },
  cls_high: { label: 'Layout jumps while loading (CLS over 0.1)', category: 'performance', severity: 'warning', fixer: 'manual', fix: 'Give images and embeds fixed sizes.' },
  tbt_high: { label: 'Page is slow to respond (blocking time over 300ms)', category: 'performance', severity: 'warning', fixer: 'manual', fix: 'Remove heavy scripts and plugins you do not need.' },
};

export interface Finding { check: string; detail?: string }

export interface AuditPage {
  id: number;
  wp_type: 'page' | 'post';
  title: string;
  link: string;
  slug: string;
  meta_title: string | null;
  meta_description: string | null;
  focus_keyword: string | null;
  stats: PageStats;
  live?: HeadSignals | null;
}

export interface PageSpeed { score: number; lcp_ms: number | null; cls: number | null; tbt_ms: number | null }
export interface SiteSignals {
  https: boolean;
  robots: { found: boolean; blocks_all: boolean } | null;
  sitemap: boolean | null;
  home: HeadSignals | null;
  speed: PageSpeed | null;
}

export interface PageResult {
  id: number; wp_type: 'page' | 'post'; title: string; url: string; slug: string;
  score: number; onpage: number; content: number; technical: number;
  findings: Finding[]; stats: PageStats; body_editable: boolean; builder: string | null;
}

export interface GroupedIssue {
  check: string; label: string; severity: Severity; category: Category; fixer: Fixer; fix: string;
  count: number; pages: { id: number; title: string; url: string }[];
}

export interface AuditResult {
  score: number;
  categories: { technical: number; onpage: number; content: number; performance: number | null };
  counts: { error: number; warning: number; notice: number };
  site_findings: Finding[];
  pages: PageResult[];
  issues: GroupedIssue[];
  speed: PageSpeed | null;
  pages_scanned: number;
}

const PENALTY: Record<Severity, number> = { error: 20, warning: 8, notice: 3 };
const SITE_PENALTY: Record<Severity, number> = { error: 25, warning: 10, notice: 4 };
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
const lc = (s: string | null | undefined) => (s ?? '').toLowerCase().trim();

export function pageFindings(p: AuditPage, dupTitles: Set<string>, dupDescs: Set<string>): Finding[] {
  const f: Finding[] = [];
  const add = (check: string, detail?: string) => f.push(detail ? { check, detail } : { check });
  const t = p.meta_title?.trim() ?? '';
  const d = p.meta_description?.trim() ?? '';
  const kw = lc(p.focus_keyword);
  const s = p.stats;
  if (!t) add('title_missing');
  else {
    if (t.length < 30 || t.length > 60) add('title_length', `${t.length} characters`);
    if (kw && !lc(t).includes(kw)) add('title_no_keyword');
    if (dupTitles.has(lc(t))) add('title_duplicate');
  }
  if (!d) add('desc_missing');
  else {
    if (d.length < 120 || d.length > 155) add('desc_length', `${d.length} characters`);
    if (dupDescs.has(lc(d))) add('desc_duplicate');
  }
  if (!kw) add('no_focus_keyword');
  if (p.live) {
    if (p.live.noindex) add('page_noindex');
    if (!p.live.canonical) add('page_no_canonical');
    if (!p.live.schema_types.length) add('page_no_schema');
    if (p.live.h1 === 0) add('page_no_h1');
    else if (p.live.h1 > 1) add('page_many_h1', `${p.live.h1} H1 headings`);
  } else if (s.h1 > 1) add('body_many_h1', `${s.h1} H1 headings`);
  if (!s.heading_order_ok) add('heading_order', `${s.skipped_levels} skipped`);
  if (s.images_no_alt > 0) add('img_no_alt', `${s.images_no_alt} of ${s.images}`);
  if (s.links_internal === 0 && s.words > 80) add('no_internal_links');
  if (kw && s.first_paragraph && !lc(s.first_paragraph).includes(kw)) add('keyword_not_in_intro');
  if (p.slug.length > 75 || /[A-Z_%]/.test(p.slug)) add('slug_untidy');
  const minWords = p.wp_type === 'post' ? 600 : 250;
  if (s.words < minWords) add('thin_content', `${s.words} words`);
  if (s.words > 600 && !s.headings.some((h) => h.level === 2)) add('no_subheadings');
  if (s.readability !== null && s.readability < 40) add('hard_to_read', `reading ease ${s.readability}`);
  return f;
}

export function siteFindings(sig: SiteSignals): Finding[] {
  const f: Finding[] = [];
  if (!sig.https) f.push({ check: 'not_https' });
  if (sig.robots) {
    if (!sig.robots.found) f.push({ check: 'robots_missing' });
    else if (sig.robots.blocks_all) f.push({ check: 'robots_blocks_all' });
  }
  if (sig.sitemap === false) f.push({ check: 'sitemap_missing' });
  if (sig.home) {
    if (sig.home.noindex) f.push({ check: 'home_noindex' });
    if (!sig.home.canonical) f.push({ check: 'home_no_canonical' });
    if (!sig.home.viewport) f.push({ check: 'no_viewport' });
    if (!sig.home.lang) f.push({ check: 'no_lang' });
    if (!sig.home.og) f.push({ check: 'no_open_graph' });
    if (!sig.home.schema_types.length) f.push({ check: 'no_schema_home' });
  }
  if (sig.speed) {
    if (sig.speed.score < 50) f.push({ check: 'speed_poor', detail: `score ${sig.speed.score}` });
    else if (sig.speed.score < 90) f.push({ check: 'speed_needs_work', detail: `score ${sig.speed.score}` });
    if (sig.speed.lcp_ms !== null && sig.speed.lcp_ms > 2500) f.push({ check: 'lcp_slow', detail: `${(sig.speed.lcp_ms / 1000).toFixed(1)}s` });
    if (sig.speed.cls !== null && sig.speed.cls > 0.1) f.push({ check: 'cls_high', detail: sig.speed.cls.toFixed(2) });
    if (sig.speed.tbt_ms !== null && sig.speed.tbt_ms > 300) f.push({ check: 'tbt_high', detail: `${Math.round(sig.speed.tbt_ms)}ms` });
  }
  return f;
}

function catScore(findings: Finding[], cat: Category, pen = PENALTY): number {
  return clamp(100 - findings.reduce((a, x) => a + (CHECKS[x.check]?.category === cat ? pen[CHECKS[x.check].severity] : 0), 0));
}

function dupes(values: (string | null)[]): Set<string> {
  const seen = new Map<string, number>();
  for (const v of values) { const k = lc(v); if (k) seen.set(k, (seen.get(k) ?? 0) + 1); }
  return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
}

export function scoreAudit(pages: AuditPage[], sig: SiteSignals): AuditResult {
  const dupT = dupes(pages.map((p) => p.meta_title));
  const dupD = dupes(pages.map((p) => p.meta_description));
  const results: PageResult[] = pages.map((p) => {
    const findings = pageFindings(p, dupT, dupD);
    return {
      id: p.id, wp_type: p.wp_type, title: p.title || p.slug, url: p.link, slug: p.slug,
      score: clamp(100 - findings.reduce((a, x) => a + PENALTY[CHECKS[x.check].severity], 0)),
      onpage: catScore(findings, 'onpage'), content: catScore(findings, 'content'), technical: catScore(findings, 'technical'),
      findings, stats: p.stats, body_editable: p.stats.body_editable, builder: p.stats.builder,
    };
  });
  const site = siteFindings(sig);
  const avg = (k: 'onpage' | 'content' | 'technical') => (results.length ? results.reduce((a, r) => a + r[k], 0) / results.length : 100);
  const technical = clamp((catScore(site, 'technical', SITE_PENALTY) * 2 + avg('technical')) / 3);
  const onpage = clamp(avg('onpage'));
  const content = clamp(avg('content'));
  const performance = sig.speed ? clamp(catScore(site, 'performance', SITE_PENALTY) * 0.5 + sig.speed.score * 0.5) : null;
  const parts: [number, number][] = [[technical, 30], [onpage, 35], [content, 25]];
  if (performance !== null) parts.push([performance, 10]);
  const wsum = parts.reduce((a, [, w]) => a + w, 0);
  const score = clamp(parts.reduce((a, [v, w]) => a + v * w, 0) / wsum);

  const groups = new Map<string, GroupedIssue>();
  const addGroup = (f: Finding, page?: PageResult) => {
    const def = CHECKS[f.check];
    if (!def) return;
    let g = groups.get(f.check);
    if (!g) { g = { check: f.check, label: def.label, severity: def.severity, category: def.category, fixer: def.fixer, fix: def.fix, count: 0, pages: [] }; groups.set(f.check, g); }
    g.count++;
    if (page && g.pages.length < 25) g.pages.push({ id: page.id, title: page.title, url: page.url });
  };
  for (const f of site) addGroup(f);
  for (const r of results) for (const f of r.findings) addGroup(f, r);
  const order: Record<Severity, number> = { error: 0, warning: 1, notice: 2 };
  const issues = [...groups.values()].sort((a, b) => order[a.severity] - order[b.severity] || b.count - a.count);
  const counts = { error: 0, warning: 0, notice: 0 };
  for (const g of issues) counts[g.severity] += g.count;
  results.sort((a, b) => a.score - b.score);
  return { score, categories: { technical, onpage, content, performance }, counts, site_findings: site, pages: results, issues, speed: sig.speed, pages_scanned: pages.length };
}

// ---------------------------------------------------------------- live signals (network)

const UA = 'Mozilla/5.0 (compatible; SEOPilotAudit/1.0; +https://seo.weexalate.com)';

async function getText(url: string, ms = 8000, max = 400_000): Promise<{ status: number; text: string } | null> {
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,text/plain,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(ms) });
    const text = (await res.text()).slice(0, max);
    return { status: res.status, text };
  } catch {
    return null;
  }
}

export function robotsBlocksAll(txt: string): boolean {
  let star = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const [k, ...rest] = line.split(':');
    const v = rest.join(':').trim();
    if (/^user-agent$/i.test(k.trim())) star = v === '*';
    else if (star && /^disallow$/i.test(k.trim()) && v === '/') return true;
  }
  return false;
}

export async function fetchPageSpeed(env: Env, url: string): Promise<PageSpeed | null> {
  const q = new URLSearchParams({ url, strategy: 'mobile', category: 'performance' });
  if (env.PAGESPEED_API_KEY) q.set('key', env.PAGESPEED_API_KEY);
  try {
    const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${q}`, { signal: AbortSignal.timeout(50_000) });
    if (!res.ok) return null;
    const b = await res.json<any>();
    const lh = b?.lighthouseResult;
    const perf = lh?.categories?.performance?.score;
    if (typeof perf !== 'number') return null;
    const num = (k: string) => (typeof lh.audits?.[k]?.numericValue === 'number' ? lh.audits[k].numericValue : null);
    return { score: Math.round(perf * 100), lcp_ms: num('largest-contentful-paint'), cls: num('cumulative-layout-shift'), tbt_ms: num('total-blocking-time') };
  } catch {
    return null;
  }
}

/** Fetch robots.txt, the sitemap, the home page and a few live pages (head signals only).
 * About 10 requests, well inside the free plan's 50 per run step. */
export async function collectSignals(env: Env, siteUrl: string, sampleUrls: string[], opts: { speed?: boolean } = {}): Promise<{ site: SiteSignals; live: Map<string, HeadSignals> }> {
  const base = siteUrl.replace(/\/$/, '');
  const live = new Map<string, HeadSignals>();
  if (env.DEMO_MODE === '1' || /\.demo\.|demo\.wp\.local/i.test(siteUrl)) return demoSignals(sampleUrls);
  const [robots, sitemap, sitemapIndex, home] = await Promise.all([
    getText(`${base}/robots.txt`, 6000, 50_000),
    getText(`${base}/sitemap_index.xml`, 6000, 20_000),
    getText(`${base}/sitemap.xml`, 6000, 20_000),
    getText(`${base}/`, 10_000),
  ]);
  const robotsFound = !!robots && robots.status === 200 && !/<html/i.test(robots.text.slice(0, 500));
  const sitemapOk = [sitemap, sitemapIndex].some((r) => r && r.status === 200 && /<(urlset|sitemapindex)\b/i.test(r.text))
    || (robotsFound && /^sitemap:/im.test(robots!.text));
  const homeHead = home && home.status < 400 ? readHead(home.text) : null;
  const pages = sampleUrls.filter((u) => u && u.replace(/\/$/, '') !== base).slice(0, 6);
  const got = await Promise.all(pages.map((u) => getText(u, 8000)));
  pages.forEach((u, i) => { const r = got[i]; if (r && r.status < 400) live.set(u, readHead(r.text)); });
  if (homeHead) live.set(`${base}/`, homeHead);
  const speed = opts.speed === false ? null : await fetchPageSpeed(env, `${base}/`);
  return {
    site: { https: base.startsWith('https://'), robots: robots ? { found: robotsFound, blocks_all: robotsFound && robotsBlocksAll(robots.text) } : null, sitemap: sitemapOk, home: homeHead, speed },
    live,
  };
}

function demoSignals(sampleUrls: string[]): { site: SiteSignals; live: Map<string, HeadSignals> } {
  const live = new Map<string, HeadSignals>();
  sampleUrls.slice(0, 6).forEach((u, i) => live.set(u, {
    title: null, description: null, canonical: i % 3 === 2 ? null : u, noindex: false, viewport: true, lang: true, og: true,
    schema_types: i % 2 ? [] : ['WebPage'], h1: i === 1 ? 2 : 1,
  }));
  return {
    site: {
      https: true, robots: { found: true, blocks_all: false }, sitemap: true,
      home: { title: 'Home', description: null, canonical: 'https://demo.wp.local/', noindex: false, viewport: true, lang: true, og: false, schema_types: [], h1: 1 },
      speed: { score: 64, lcp_ms: 3400, cls: 0.04, tbt_ms: 380 },
    },
    live,
  };
}

/** Audit one public page on its own (the "Audit a page" skill). */
export function auditSinglePage(html: string, url: string, siteUrl: string, focusKeyword: string | null, wpType: 'page' | 'post' = 'page'): PageResult {
  const head = readHead(html);
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
  // Leave out the site header, menu and footer where the theme marks them.
  const main = body.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? body.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ?? body;
  const stats = analyzeHtml(main, siteUrl);
  stats.builder = stats.builder ?? (/elementor/i.test(body) ? 'elementor' : null);
  const slug = (() => { try { return new URL(url).pathname.replace(/^\/|\/$/g, '').split('/').pop() ?? ''; } catch { return ''; } })();
  const page: AuditPage = {
    id: 0, wp_type: wpType, title: head.title ?? url, link: url, slug,
    meta_title: head.title, meta_description: head.description, focus_keyword: focusKeyword, stats, live: head,
  };
  const findings = pageFindings(page, new Set(), new Set());
  return {
    id: 0, wp_type: wpType, title: page.title, url, slug,
    score: clamp(100 - findings.reduce((a, x) => a + PENALTY[CHECKS[x.check].severity], 0)),
    onpage: catScore(findings, 'onpage'), content: catScore(findings, 'content'), technical: catScore(findings, 'technical'),
    findings, stats, body_editable: stats.body_editable, builder: stats.builder,
  };
}
