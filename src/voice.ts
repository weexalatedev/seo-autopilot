// Brand Voice Card normalisation. The card (plus its global prompt) is the system prompt for
// every AI call for a client, so it is cleaned and size-capped before it is stored.

import type { VoiceCardContent } from './types';

export const GLOBAL_PROMPT_MAX = 4000;
const LIST_KEYS = [
  'services', 'cities', 'banned_words', 'competitors_never_mention', 'claims_never_invent',
  'proof', 'good_examples', 'bad_examples', 'real_questions',
] as const;
const TEXT_KEYS = ['business', 'audience', 'not_audience', 'tone'] as const;

function list(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n|,/) : [];
  return raw.map((x) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)).filter(Boolean).slice(0, 50);
}

/** Returns a clean card, or an error message when the input is not usable. */
export function normalizeVoiceCard(input: unknown): { ok: true; card: VoiceCardContent } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'content object required' };
  const o = input as Record<string, unknown>;
  const card = {} as VoiceCardContent;
  for (const k of TEXT_KEYS) card[k] = typeof o[k] === 'string' ? (o[k] as string).replace(/\s+/g, ' ').trim().slice(0, 1000) : '';
  for (const k of LIST_KEYS) card[k] = list(o[k]);
  if (o.global_prompt !== undefined && typeof o.global_prompt !== 'string') return { ok: false, error: 'global_prompt must be text' };
  const gp = typeof o.global_prompt === 'string' ? o.global_prompt.replace(/\r\n/g, '\n').trim() : '';
  if (gp.length > GLOBAL_PROMPT_MAX) return { ok: false, error: `global prompt is too long (max ${GLOBAL_PROMPT_MAX} characters)` };
  card.global_prompt = gp;
  if (!card.tone) card.tone = 'direct, plain, no hype';
  return { ok: true, card };
}
