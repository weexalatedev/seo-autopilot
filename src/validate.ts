// Strict-output validation helpers shared by every agent and the tests.
// Blueprint rule: "Return strict JSON only" — validate, clamp, never guess facts.

/** Pull the first JSON object out of a model response (handles ``` fences / chatter). */
export function extractJson(text: string): Record<string, unknown> {
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('no JSON object found in model output');
  const parsed = JSON.parse(t.slice(start, end + 1));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('model output is not a JSON object');
  }
  return parsed as Record<string, unknown>;
}

/** Title must stay < 60 chars; truncate on a word boundary, never mid-word. */
export function clampTitle(title: string, max = 60): string {
  const t = title.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const lastSpace = cut.lastIndexOf(' ');
  let out = lastSpace > 30 ? cut.slice(0, lastSpace) : t.slice(0, max);
  // Prefer ending at a whole segment ("Page | Brand") over a cut-off phrase after a separator.
  const seps = [' | ', ' — ', ' – ', ' - ', ': '].map((sep) => out.lastIndexOf(sep)).filter((i) => i >= 30);
  if (seps.length) out = out.slice(0, Math.max(...seps));
  return out.replace(/[\s|,:;\-–—]+$/, '').trim();
}

/** Bring a meta description into the 120–155 window. Returns null if it cannot fit honestly. */
export function normalizeDescription(desc: string): { text: string; padded: boolean } | null {
  let d = desc.replace(/\s+/g, ' ').trim();
  if (d.length > 155) {
    const cut = d.slice(0, 156);
    const lastSpace = cut.lastIndexOf(' ');
    d = (lastSpace > 90 ? cut.slice(0, lastSpace) : d.slice(0, 155)).trim();
    return { text: d, padded: false };
  }
  if (d.length >= 120) return { text: d, padded: false };
  // Too short: pad with plain, honest CTAs — never with invented claims.
  const closers = [
    'Contact us today to get started.',
    'Call now to book a free consultation with our local team.',
    'Visit our site to request a quick quote for your requirement today.',
  ];
  let i = 0;
  while (d.length < 120 && i < closers.length) {
    d = `${d} ${closers[i++]}`.trim();
  }
  if (d.length > 155) {
    const cut = d.slice(0, 156);
    const lastSpace = cut.lastIndexOf(' ');
    d = (lastSpace > 90 ? cut.slice(0, lastSpace) : d.slice(0, 155)).trim();
  }
  return { text: d, padded: i > 0 };

}

const PRICE_RE = /(?:₹|Rs\.?|INR|\$)\s?\d/i;

/** Detect invented prices/testimonial-speak that the Voice Card did not supply. */
export function hasInventedPrice(text: string): boolean {
  return PRICE_RE.test(text);
}

export function hasBannedWord(text: string, banned: string[]): string | null {
  const low = text.toLowerCase();
  for (const w of banned) {
    const word = w.trim().toLowerCase();
    if (word && low.includes(word)) return w;
  }
  return null;
}

export function toSlug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

/** WordPress address as typed by a person → "https://host" (origin only), or null when it can't be used.
 * A bare domain like "chartrick.com" gets https:// added; plain http:// is refused. */
export function normalizeWpUrl(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let s = input.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s.replace(/^\/+/, '')}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || !u.hostname.includes('.')) return null;
  return u.origin;
}
