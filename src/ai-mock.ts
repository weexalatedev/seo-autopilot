// Deterministic mock provider — used when no API keys are configured or AI_MOCK=1.
// Lets the full agent pipeline run end-to-end in local dev, CI and demos without
// spending anything. Outputs follow the same schemas the real models must return.

import { clampTitle, normalizeDescription, toSlug } from './validate';
import type { VoiceCardContent } from './types';

interface PageInput { id: number; title: string; extract?: string; wp_type?: string }

function focusFor(page: PageInput, voice: Partial<VoiceCardContent>): string {
  const stop = new Set(['home', 'about', 'us', 'welcome', 'page', 'the', 'and', 'for', 'in', 'our']);
  const words = page.title.split(/\s+/).filter((w) => w && !stop.has(w.toLowerCase()));
  const base = words.length ? words.join(' ') : (voice.services?.[0] ?? 'our services');
  return base;
}

export function mockMeta(data: { pages: PageInput[]; voice: Partial<VoiceCardContent>; links?: { url: string; anchor: string }[] }): Record<string, unknown> {
  const voice = data.voice ?? {};
  const business = voice.business || 'WeExalate client';
  const city = voice.cities?.[0] || 'Vapi';
  const results = data.pages.map((p) => {
    const focus = focusFor(p, voice);
    const title = clampTitle(`${focus} in ${city} | ${business}`);
    let desc = `${business} provides ${focus.toLowerCase()} in ${city}. Trusted local team, clear pricing on request, and service you can call directly.`;
    if (desc.length > 155) desc = desc.slice(0, 152).trim() + '...';
    const nd = normalizeDescription(desc);
    const faqs = (voice.real_questions ?? []).slice(0, 2).map((q) => ({
      q,
      a: `${business} handles this directly — talk to our team in ${city} for a specific answer about ${focus.toLowerCase()}.`,
    }));
    return {
      post_id: p.id,
      title,
      description: nd ? nd.text : desc,
      slug: toSlug(`${focus}-${city}`),
      focus_keyword: `${focus.toLowerCase()} ${city.toLowerCase()}`,
      faq: faqs,
      internal_links: (data.links ?? []).slice(0, 2),
    };
  });
  return { results, needs_info: [] };
}

export function mockStrategy(data: { services?: string[]; cities?: string[]; pages?: PageInput[] }): Record<string, unknown> {
  const services = data.services?.length ? data.services : ['generator sales', 'generator service'];
  const cities = data.cities?.length ? data.cities : ['Vapi', 'Valsad'];
  const map: Record<string, unknown>[] = [];
  for (const s of services) {
    for (const c of cities) {
      map.push({
        focus_keyword: `${s} in ${c}`.toLowerCase(),
        target_url: `/${toSlug(`${s}-${c}`)}`,
        intent: 'commercial',
        secondary: [`${s} near me`, `best ${s} ${c}`.toLowerCase(), `${s} price ${c}`.toLowerCase()],
        existing_page: data.pages?.find((p) => p.title.toLowerCase().includes(s.split(' ')[0]))?.title ?? null,
      });
    }
  }
  const calendar = [1, 2, 3, 4].map((w) => ({
    week: w,
    title: `${services[w % services.length]} — what to check before you buy`,
    keyword: `${services[w % services.length]} guide`.toLowerCase(),
    type: 'blog',
  }));
  return { map, calendar };
}

export function mockOutline(data: { title?: string; keyword?: string }): Record<string, unknown> {
  const k = data.keyword || data.title || 'the topic';
  return {
    title: clampTitle(data.title || `${k}: a plain guide`),
    outline: [
      { heading: `What ${k} actually means`, points: ['Plain definition', 'Who it is for', 'Common confusion'] },
      { heading: 'How to choose', points: ['Checklist', 'Mistakes to avoid', 'When to call a pro'] },
      { heading: 'Next steps', points: ['What we do', 'How to reach us'] },
    ],
  };
}

export function mockContentFill(data: { title?: string; outline?: { heading: string; points: string[] }[]; voice?: Partial<VoiceCardContent> }): Record<string, unknown> {
  const voice = data.voice ?? {};
  const business = voice.business || 'our team';
  const sections = (data.outline ?? []).map((s) => `## ${s.heading}\n\n${s.points.map((p) => `- ${p}`).join('\n')}`);
  return {
    markdown: `# ${data.title ?? 'Draft'}\n\n${sections.join('\n\n')}\n\nTalk to ${business} to get this done properly — we keep it plain and practical.\n`,
  };
}

export function mockReport(data: { client?: string; delta?: { impressionsPct?: number; clicks?: number; clicksPrior?: number } }): Record<string, unknown> {
  const d = data.delta ?? {};
  const up = (d.impressionsPct ?? 0) >= 0;
  return {
    summary: up
      ? `Steady progress for ${data.client ?? 'your site'} this week: impressions moved ${d.impressionsPct ?? 0}% versus the prior 28 days. Fixes from the weekly run are indexed and starting to show.`
      : `A flat week for ${data.client ?? 'your site'} — impressions ${d.impressionsPct ?? 0}%. That is normal in the first month; foundations were fixed and content is queued.`,
    wins: [
      `${(d.clicks ?? 0)} clicks in the last 28 days${d.clicksPrior != null ? ` (prior: ${d.clicksPrior})` : ''}`,
      'Meta fixes from this week are live after your approval',
      'Reporting delivered every Friday as promised',
    ],
    next: ['Publish the next calendar post', 'Review local pages for the second city', 'Check indexing of approved fixes'],
    note: 'Flat weeks reported honestly are why clients stay in month 4.',
  };
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2);

/** On-page edits: alt text from the file name and page, an intro with the keyword, links by shared words. */
export function mockOnPage(data: { pages?: { id: number; title: string; focus_keyword?: string | null; first_paragraph?: string; images?: string[]; candidates?: { url: string; anchor: string }[]; city?: string }[] }): Record<string, unknown> {
  const results = (data.pages ?? []).map((p) => {
    const kw = p.focus_keyword || p.title.toLowerCase();
    const alt_text = (p.images ?? []).slice(0, 10).map((src) => {
      const file = (src.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').replace(/\d+/g, '').trim();
      return { src, alt: `${file || 'Photo'} for ${p.title}`.replace(/^./, (c) => c.toUpperCase()).slice(0, 100) };
    });
    const intro = p.first_paragraph && !p.first_paragraph.toLowerCase().includes(kw.toLowerCase())
      ? `${p.title}: ${kw} from a local team${p.city ? ` in ${p.city}` : ''}. ${p.first_paragraph}`.slice(0, 600)
      : undefined;
    const own = new Set(words(p.title));
    const internal_links = (p.candidates ?? [])
      .filter((c) => words(c.anchor).some((w) => !own.has(w)))
      .slice(0, 2)
      .map((c) => ({ anchor: c.anchor, url: c.url }));
    return { post_id: p.id, alt_text, intro, internal_links };
  });
  return { results };
}

/** Skills that need writing: keyword ideas, title and description options, post ideas. */
export function mockSkill(data: { skill?: string; page?: { title?: string; focus_keyword?: string | null }; services?: string[]; cities?: string[]; queries?: string[]; topic?: string; count?: number; business?: string }): Record<string, unknown> {
  const city = data.cities?.[0] ?? 'your city';
  const services = data.services?.length ? data.services : ['your main service'];
  const n = Math.min(Math.max(Number(data.count ?? 5), 1), 10);
  if (data.skill === 'keyword_ideas') {
    const ideas = services.flatMap((s) => [
      { keyword: `${s} ${city}`.toLowerCase(), intent: 'local', why: 'People nearby searching for this service' },
      { keyword: `${s} near me`.toLowerCase(), intent: 'local', why: 'Common mobile search' },
      { keyword: `${s} cost`.toLowerCase(), intent: 'commercial', why: 'Price research before calling' },
      { keyword: `how to choose ${s}`.toLowerCase(), intent: 'informational', why: 'Good topic for a blog post' },
    ]);
    for (const q of data.queries ?? []) ideas.push({ keyword: q, intent: 'existing', why: 'You already show up for this in Google' });
    return { keywords: ideas.slice(0, Math.max(n, 8)) };
  }
  if (data.skill === 'meta_rewrite') {
    const t = data.page?.title ?? services[0];
    const kw = data.page?.focus_keyword ?? `${t} ${city}`;
    const options = Array.from({ length: n }, (_, i) => {
      const title = clampTitle([`${t} in ${city}`, `${t} | Fast, Local Help`, `${kw} | Book a Visit`, `${t}: Prices and Booking`, `Trusted ${t} in ${city}`][i % 5]);
      let description = `${t} in ${city} from a local team you can call directly. Clear quotes, genuine parts and quick visits. Ask for a callback today.`;
      if (description.length > 155) description = description.slice(0, 152).trim() + '...';
      return { title, description: normalizeDescription(description)?.text ?? description, focus_keyword: String(kw).toLowerCase() };
    });
    return { options };
  }
  if (data.skill === 'post_ideas') {
    const topic = data.topic || services[0];
    return { ideas: Array.from({ length: n }, (_, i) => ({ title: [`How often should you service ${topic}?`, `${topic}: a simple buying guide`, `5 signs your ${topic} needs attention`, `${topic} costs in ${city} explained`, `${topic} questions our customers ask`][i % 5], keyword: `${topic} ${city}`.toLowerCase() })) };
  }
  return { text: 'Done.' };
}
