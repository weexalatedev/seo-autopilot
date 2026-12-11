// Brand Voice Card normalisation. The card (plus its global prompt) is the system prompt for
// every AI call for a client, so it is cleaned and size-capped before it is stored.

import type { VoiceCardContent } from './types';

export const GLOBAL_PROMPT_MAX = 4000;
const LIST_KEYS = [
  'services', 'cities', 'banned_words', 'competitors_never_mention', 'claims_never_invent',
  'proof', 'good_examples', 'bad_examples', 'real_questions', 'words_to_use',
] as const;
export const CLIENT_PROMPT_MAX = 2000;

/** Fields a client owner may edit in their portal. Everything else is the agency's layer:
 * the agency's global prompt and its never-mention / never-invent lists, which clients
 * neither see nor override. */
export const CLIENT_FIELDS = [
  'business', 'services', 'cities', 'audience', 'not_audience', 'tone', 'words_to_use', 'banned_words',
  'proof', 'good_examples', 'bad_examples', 'real_questions', 'client_prompt',
] as const;
export const AGENCY_FIELDS = ['global_prompt', 'competitors_never_mention', 'claims_never_invent'] as const;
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
  if (o.client_prompt !== undefined && typeof o.client_prompt !== 'string') return { ok: false, error: 'your prompt must be text' };
  const cp = typeof o.client_prompt === 'string' ? o.client_prompt.replace(/\r\n/g, '\n').trim() : '';
  if (cp.length > CLIENT_PROMPT_MAX) return { ok: false, error: `your prompt is too long (max ${CLIENT_PROMPT_MAX} characters)` };
  card.client_prompt = cp;
  if (!card.tone) card.tone = 'direct, plain, no hype';
  return { ok: true, card };
}

/** A client's edit: their fields from the input, the agency's layer kept from the current card. */
export function mergeClientVoice(current: VoiceCardContent | null, input: unknown): { ok: true; card: VoiceCardContent } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'content object required' };
  const o = input as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...(current ?? {}) };
  for (const k of CLIENT_FIELDS) if (o[k] !== undefined) merged[k] = o[k];
  for (const k of AGENCY_FIELDS) merged[k] = (current as Record<string, unknown> | null)?.[k] ?? (k === 'global_prompt' ? '' : []);
  return normalizeVoiceCard(merged);
}

/** What a client sees: the card without the agency's layer. */
export function clientVoiceView(card: VoiceCardContent | null): Partial<VoiceCardContent> | null {
  if (!card) return null;
  const v: Record<string, unknown> = { ...card };
  for (const k of AGENCY_FIELDS) delete v[k];
  return v as Partial<VoiceCardContent>;
}

/** Names of fields that differ between two versions. */
export function voiceChanges(a: Partial<VoiceCardContent> | null, b: Partial<VoiceCardContent> | null): string[] {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  // An empty string, an empty list and a missing field all mean "not set".
  const norm = (v: unknown) => (v == null || v === '' || (Array.isArray(v) && !v.length) ? null : v);
  return [...keys].filter((k) => JSON.stringify(norm((a as any)?.[k])) !== JSON.stringify(norm((b as any)?.[k]))).sort();
}
