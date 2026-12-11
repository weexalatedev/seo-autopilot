import { describe, it, expect } from 'vitest';
import { validateMetaDraft } from '../src/agents/meta';
import { mockMeta, mockStrategy, mockReport } from '../src/ai-mock';

const VOICE = {
  business: 'Sharma Power Systems',
  services: ['Silent genset sales', 'Generator repair'],
  cities: ['Vapi', 'Valsad'],
  banned_words: ['world-class', 'revolutionary'],
  claims_never_invent: ['prices'],
  real_questions: ['How often should a genset be serviced?'],
};

describe('meta agent validation (the human-in-the-loop quality gate)', () => {
  it('accepts a good draft and clamps it to spec', () => {
    const r = validateMetaDraft(
      { post_id: 1, title: 'Silent Genset Service in Vapi — Sharma Power Systems and more text that overflows the sixty character limit for sure', description: 'Short.', faq: [] },
      VOICE.banned_words
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.draft.title.length).toBeLessThanOrEqual(60);
      expect(r.draft.description.length).toBeGreaterThanOrEqual(120);
      expect(r.draft.description.length).toBeLessThanOrEqual(155);
    }
  });

  it('rejects banned words instead of publishing them', () => {
    const r = validateMetaDraft({ post_id: 1, title: 'World-class genset service in Vapi', description: 'x'.repeat(130) }, VOICE.banned_words);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('banned word');
  });

  it('rejects invented prices', () => {
    const r = validateMetaDraft({ post_id: 1, title: 'Genset service in Vapi', description: 'DG sets from ₹49,999 with free installation.' }, VOICE.banned_words);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('price');
  });
});

describe('mock provider (used when no keys are configured)', () => {
  it('returns schema-valid meta within the char windows', () => {
    const out = mockMeta({
      pages: [{ id: 101, title: 'Home', extract: 'silent genset sales and service' }],
      voice: VOICE,
    });
    const results = out.results as any[];
    expect(results).toHaveLength(1);
    expect(results[0].title.length).toBeLessThanOrEqual(60);
    expect(results[0].description.length).toBeGreaterThanOrEqual(120);
    expect(results[0].description.length).toBeLessThanOrEqual(155);
  });

  it('builds a keyword map with one focus keyword per service x city and a 4-week calendar', () => {
    const out = mockStrategy({ services: VOICE.services, cities: VOICE.cities });
    const map = out.map as any[];
    const keywords = map.map((m) => m.focus_keyword);
    expect(new Set(keywords).size).toBe(keywords.length); // no cannibalisation
    expect((out.calendar as any[])).toHaveLength(4);
  });

  it('writes honest reports even for flat weeks', () => {
    const out = mockReport({ client: 'Pilot', delta: { impressionsPct: -3, clicks: 10, clicksPrior: 12 } });
    expect(String(out.summary)).toContain('flat week');
    expect(Array.isArray(out.wins)).toBe(true);
  });
});
