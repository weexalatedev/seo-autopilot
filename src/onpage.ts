// On-page analysis and safe on-page edits. Pure functions, no network, unit-tested.
//
// analyzeHtml reads a page body (or a whole rendered page) and returns the facts the audit
// scores: headings and their order, images without alt text, links, word count, readability,
// first paragraph, and which page builder made it.
//
// applyOnPageOps changes a page's raw WordPress content in small, predictable ways only:
// extra H1s become H2s, skipped heading levels are closed up, empty alt text is filled,
// the first plain paragraph is replaced, and phrases already in the text become links.
// Pages made with a page builder (Elementor, Divi and the like) keep their layout in places
// the WordPress API doesn't expose, so their body is never edited; only the page title is.

export type Builder = 'elementor' | 'divi' | 'wpbakery' | 'beaver' | 'oxygen' | 'bricks' | 'thrive' | null;

export const BUILDER_LABEL: Record<Exclude<Builder, null>, string> = {
  elementor: 'Elementor', divi: 'Divi', wpbakery: 'WPBakery', beaver: 'Beaver Builder',
  oxygen: 'Oxygen', bricks: 'Bricks', thrive: 'Thrive Architect',
};

export interface Heading { level: number; text: string }
export interface PageStats {
  words: number;
  h1: number;
  headings: Heading[];
  heading_order_ok: boolean;
  skipped_levels: number;
  images: number;
  images_no_alt: number;
  images_no_alt_src: string[];
  links_internal: number;
  links_external: number;
  readability: number | null; // Flesch reading ease, 0 to 100, higher is easier
  first_paragraph: string;
  builder: Builder;
  body_editable: boolean;
}

export interface HeadSignals {
  title: string | null;
  description: string | null;
  canonical: string | null;
  noindex: boolean;
  viewport: boolean;
  lang: boolean;
  og: boolean;
  schema_types: string[];
  h1: number;
}

const ENT: Record<string, string> = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#039;': "'", '&rsquo;': "'", '&lsquo;': "'", '&ldquo;': '"', '&rdquo;': '"', '&ndash;': '-', '&mdash;': '-' };

export function textOf(html: string): string {
  return html
    .replace(/<(script|style|noscript|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[#a-z0-9]+;/gi, (m) => ENT[m.toLowerCase()] ?? ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectBuilder(html: string): Builder {
  if (/data-elementor-type|class="[^"]*\belementor[-\s"]|elementor-widget/i.test(html)) return 'elementor';
  if (/\[et_pb_|class="[^"]*\bet_pb_/i.test(html)) return 'divi';
  if (/\[vc_row|class="[^"]*\bvc_row/i.test(html)) return 'wpbakery';
  if (/class="[^"]*\bfl-builder/i.test(html)) return 'beaver';
  if (/class="[^"]*\bct-section/i.test(html)) return 'oxygen';
  if (/class="[^"]*\bbrxe-/i.test(html)) return 'bricks';
  if (/class="[^"]*\btve_|thrv_wrapper/i.test(html)) return 'thrive';
  return null;
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  if (!m) return null;
  return m[2] ?? m[3] ?? m[4] ?? '';
}

function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const groups = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '').match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
}

/** Flesch reading ease for English text; null when there is too little text to judge. */
export function readingEase(text: string): number | null {
  const words = text.split(/\s+/).filter((w) => /[a-z]/i.test(w));
  if (words.length < 60) return null;
  const sentences = Math.max(1, (text.match(/[.!?]+(\s|$)/g) ?? []).length);
  const syl = words.reduce((a, w) => a + syllables(w), 0);
  const score = 206.835 - 1.015 * (words.length / sentences) - 84.6 * (syl / words.length);
  return Math.max(0, Math.min(100, Math.round(score)));
}

function hostOf(u: string): string | null {
  try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; }
}

export function headingsOf(html: string): Heading[] {
  const out: Heading[] = [];
  for (const m of html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) out.push({ level: Number(m[1]), text: textOf(m[2]).slice(0, 200) });
  return out;
}

/** Facts about a page body. siteUrl tells internal links from external ones. */
export function analyzeHtml(html: string, siteUrl: string): PageStats {
  const src = html.length > 300_000 ? html.slice(0, 300_000) : html;
  const text = textOf(src);
  const words = text ? text.split(/\s+/).length : 0;
  const headings = headingsOf(src);
  let skipped = 0;
  let prev = 0;
  for (const h of headings) {
    if (prev && h.level > prev + 1) skipped++;
    prev = h.level;
  }
  const imgs = [...src.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const noAlt = imgs.filter((t) => { const a = attr(t, 'alt'); return a === null || !a.trim(); });
  const site = hostOf(siteUrl);
  let internal = 0, external = 0;
  for (const m of src.matchAll(/<a\b[^>]*>/gi)) {
    const href = attr(m[0], 'href');
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) continue;
    if (href.startsWith('/') && !href.startsWith('//')) { internal++; continue; }
    const h = hostOf(href.startsWith('//') ? 'https:' + href : href);
    if (!h) continue;
    if (site && (h === site || h.endsWith('.' + site))) internal++; else external++;
  }
  const firstP = src.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
  const builder = detectBuilder(src);
  return {
    words,
    h1: headings.filter((h) => h.level === 1).length,
    headings: headings.slice(0, 60),
    heading_order_ok: skipped === 0,
    skipped_levels: skipped,
    images: imgs.length,
    images_no_alt: noAlt.length,
    images_no_alt_src: noAlt.map((t) => attr(t, 'src') ?? '').filter(Boolean).slice(0, 20),
    links_internal: internal,
    links_external: external,
    readability: readingEase(text),
    first_paragraph: firstP ? textOf(firstP[1]).slice(0, 600) : text.slice(0, 300),
    builder,
    body_editable: builder === null,
  };
}

/** Signals from the <head> and top of a fully rendered public page. */
export function readHead(html: string): HeadSignals {
  const headEnd = html.search(/<\/head>/i);
  const head = headEnd > 0 ? html.slice(0, headEnd) : html.slice(0, 60_000);
  const meta = (pred: RegExp) => {
    for (const m of head.matchAll(/<meta\b[^>]*>/gi)) if (pred.test(m[0])) return attr(m[0], 'content');
    return null;
  };
  const canon = [...head.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).find((t) => /rel\s*=\s*["']?canonical/i.test(t));
  const types = new Set<string>();
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    for (const t of m[1].matchAll(/"@type"\s*:\s*(\[[^\]]*\]|"[^"]+")/g)) {
      for (const one of t[1].matchAll(/"([^"]+)"/g)) types.add(one[1]);
    }
  }
  const titleM = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const robots = meta(/name\s*=\s*["']?robots/i) ?? '';
  return {
    title: titleM ? textOf(titleM[1]) : null,
    description: meta(/name\s*=\s*["']?description/i),
    canonical: canon ? attr(canon, 'href') : null,
    noindex: /noindex/i.test(robots),
    viewport: meta(/name\s*=\s*["']?viewport/i) !== null,
    lang: /<html\b[^>]*\slang\s*=/i.test(html),
    og: meta(/property\s*=\s*["']?og:title/i) !== null,
    schema_types: [...types].slice(0, 20),
    h1: (html.match(/<h1\b/gi) ?? []).length,
  };
}

// ---------------------------------------------------------------- edits

export interface OnPageOps {
  /** New WordPress page title (most themes show it as the page's H1). Allowed on builder pages. */
  title?: string;
  /** Turn every H1 after the first one in the body into an H2. */
  demote_extra_h1?: boolean;
  /** Close up skipped heading levels (an H4 straight after an H2 becomes an H3). */
  fix_heading_order?: boolean;
  /** Fill empty alt text, matched by image src. */
  alt_text?: { src: string; alt: string }[];
  /** Replace the text of the first plain paragraph. */
  intro?: string;
  /** Link the first plain-text use of each anchor phrase. */
  internal_links?: { anchor: string; url: string }[];
}

export interface OnPageResult {
  content: string;
  changed: boolean;
  applied: string[];
  skipped: string[];
}

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function demoteExtraH1(html: string): { html: string; n: number } {
  let seen = 0, n = 0;
  const out = html.replace(/<h1(\b[^>]*)>([\s\S]*?)<\/h1>/gi, (m, a, inner) => {
    seen++;
    if (seen === 1) return m;
    n++;
    return `<h2${a}>${inner}</h2>`;
  });
  // Gutenberg keeps the level in the block comment too.
  const fixed = n ? out.replace(/<!-- wp:heading \{([^}]*)"level":1([^}]*)\} -->(\s*<h2)/g, '<!-- wp:heading {$1"level":2$2} -->$3') : out;
  return { html: fixed, n };
}

function fixHeadingOrder(html: string): { html: string; n: number } {
  let prev = 0, n = 0;
  const out = html.replace(/<h([1-6])(\b[^>]*)>([\s\S]*?)<\/h\1>/gi, (m, lv, a, inner) => {
    let level = Number(lv);
    if (prev && level > prev + 1) { level = prev + 1; n++; }
    prev = level;
    return level === Number(lv) ? m : `<h${level}${a}>${inner}</h${level}>`;
  });
  return { html: out, n };
}

function setAlt(html: string, items: { src: string; alt: string }[]): { html: string; n: number } {
  let n = 0;
  let out = html;
  for (const it of items) {
    const alt = it.alt.replace(/\s+/g, ' ').trim().slice(0, 125);
    if (!it.src || !alt) continue;
    out = out.replace(/<img\b[^>]*>/gi, (tag) => {
      const src = attr(tag, 'src');
      if (src !== it.src) return tag;
      const cur = attr(tag, 'alt');
      if (cur !== null && cur.trim()) return tag;
      n++;
      if (cur !== null) return tag.replace(/\salt\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/i, ` alt="${escHtml(alt)}"`);
      return tag.replace(/<img\b/i, `<img alt="${escHtml(alt)}"`);
    });
  }
  return { html: out, n };
}

function replaceIntro(html: string, intro: string): { html: string; ok: boolean } {
  const text = intro.replace(/\s+/g, ' ').trim();
  if (!text) return { html, ok: false };
  const re = /<p(\b[^>]*)>([\s\S]*?)<\/p>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const inner = m[2];
    if (/<(img|iframe|video|figure|script|form|input|button|svg)\b/i.test(inner) || !textOf(inner)) continue;
    const next = `<p${m[1]}>${escHtml(text)}</p>`;
    return { html: html.slice(0, m.index) + next + html.slice(m.index + m[0].length), ok: true };
  }
  return { html, ok: false };
}

function addLink(html: string, anchor: string, url: string): { html: string; ok: boolean } {
  const phrase = anchor.trim();
  if (phrase.length < 3 || !/^https?:\/\/|^\//.test(url)) return { html, ok: false };
  if (new RegExp(`href=["']${escRe(url)}["']`, 'i').test(html)) return { html, ok: false };
  const re = /<p(\b[^>]*)>([\s\S]*?)<\/p>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const inner = m[2];
    // Split the paragraph into tags and text; only touch text outside an existing link.
    const parts = inner.split(/(<[^>]+>)/);
    let inLink = 0;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part.startsWith('<')) {
        if (/^<a\b/i.test(part)) inLink++;
        else if (/^<\/a>/i.test(part)) inLink = Math.max(0, inLink - 1);
        continue;
      }
      if (inLink) continue;
      const hit = part.match(new RegExp(`\\b${escRe(phrase)}\\b`, 'i'));
      if (!hit || hit.index === undefined) continue;
      parts[i] = part.slice(0, hit.index) + `<a href="${escHtml(url)}">${hit[0]}</a>` + part.slice(hit.index + hit[0].length);
      const newInner = parts.join('');
      const start = m.index + m[0].indexOf(inner);
      return { html: html.slice(0, start) + newInner + html.slice(start + inner.length), ok: true };
    }
  }
  return { html, ok: false };
}

/** Apply body edits to raw WordPress content. Title is applied separately (it is a post field). */
export function applyOnPageOps(raw: string, ops: OnPageOps): OnPageResult {
  let html = raw;
  const applied: string[] = [];
  const skipped: string[] = [];
  if (ops.demote_extra_h1) {
    const r = demoteExtraH1(html);
    html = r.html;
    if (r.n) applied.push(`Changed ${r.n} extra H1 heading${r.n > 1 ? 's' : ''} to H2`); else skipped.push('No extra H1 headings found');
  }
  if (ops.fix_heading_order) {
    const r = fixHeadingOrder(html);
    html = r.html;
    if (r.n) applied.push(`Fixed ${r.n} skipped heading level${r.n > 1 ? 's' : ''}`); else skipped.push('Heading order was already fine');
  }
  if (ops.alt_text?.length) {
    const r = setAlt(html, ops.alt_text);
    html = r.html;
    if (r.n) applied.push(`Added alt text to ${r.n} image${r.n > 1 ? 's' : ''}`); else skipped.push('Images already had alt text');
  }
  if (ops.intro) {
    const r = replaceIntro(html, ops.intro);
    html = r.html;
    if (r.ok) applied.push('Rewrote the opening paragraph'); else skipped.push('No plain opening paragraph to rewrite');
  }
  for (const l of ops.internal_links ?? []) {
    const r = addLink(html, l.anchor, l.url);
    html = r.html;
    if (r.ok) applied.push(`Linked "${l.anchor}" to ${l.url}`); else skipped.push(`Could not place a link for "${l.anchor}"`);
  }
  return { content: html, changed: html !== raw, applied, skipped };
}

/** Plain-English lines for an approval card. */
export function describeOps(ops: OnPageOps): string[] {
  const out: string[] = [];
  if (ops.title) out.push(`Page title (H1): ${ops.title}`);
  if (ops.demote_extra_h1) out.push('Change extra H1 headings to H2');
  if (ops.fix_heading_order) out.push('Close up skipped heading levels');
  if (ops.alt_text?.length) out.push(`Alt text for ${ops.alt_text.length} image${ops.alt_text.length > 1 ? 's' : ''}: ${ops.alt_text.map((a) => `"${a.alt}"`).join(', ')}`);
  if (ops.intro) out.push(`New opening paragraph: ${ops.intro}`);
  for (const l of ops.internal_links ?? []) out.push(`Link "${l.anchor}" to ${l.url}`);
  return out;
}

/** Keeps only well-formed ops; drops body edits for builder pages. */
export function cleanOps(input: unknown, bodyEditable: boolean): OnPageOps {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const ops: OnPageOps = {};
  if (typeof o.title === 'string' && o.title.trim()) ops.title = o.title.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!bodyEditable) return ops;
  if (o.demote_extra_h1 === true) ops.demote_extra_h1 = true;
  if (o.fix_heading_order === true) ops.fix_heading_order = true;
  if (Array.isArray(o.alt_text)) {
    ops.alt_text = o.alt_text
      .filter((a: any) => a && typeof a.src === 'string' && typeof a.alt === 'string' && a.alt.trim())
      .map((a: any) => ({ src: a.src, alt: a.alt.replace(/\s+/g, ' ').trim().slice(0, 125) }))
      .slice(0, 20);
    if (!ops.alt_text.length) delete ops.alt_text;
  }
  if (typeof o.intro === 'string' && o.intro.trim().length >= 40) ops.intro = o.intro.replace(/\s+/g, ' ').trim().slice(0, 700);
  if (Array.isArray(o.internal_links)) {
    ops.internal_links = o.internal_links
      .filter((l: any) => l && typeof l.anchor === 'string' && typeof l.url === 'string' && l.anchor.trim().length >= 3)
      .map((l: any) => ({ anchor: l.anchor.trim().slice(0, 80), url: l.url.trim() }))
      .slice(0, 5);
    if (!ops.internal_links.length) delete ops.internal_links;
  }
  return ops;
}

export const hasOps = (o: OnPageOps) => Object.keys(o).length > 0;

/** Small stable hash, to tell whether a page changed after an edit. */
export function hashText(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 + c, 2246822519) >>> 0;
  }
  return `${s.length.toString(36)}-${h1.toString(36)}-${h2.toString(36)}`;
}
