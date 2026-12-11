// Shared agent plumbing: context loading, the Brand Voice Card system prompt
// (blueprint §05), run-step rows and agent-log rows.

import { insert, nowIso, exec, one } from '../db';
import type { AgentName, ClientRow, Env, RunStepRow, SiteRow, VoiceCardContent } from '../types';
import { newId } from '../ids';
import { effectiveSeoPlugin, getSettings } from '../settings';
import type { WpSite } from '../wp';

export interface AgentCtx {
  env: Env;
  runId: string;
  clientId: string;
  siteId: string;
  client: ClientRow;
  site: SiteRow;
  voice: VoiceCardContent | null;
}

export async function loadCtx(env: Env, clientId: string, siteId: string, runId: string): Promise<AgentCtx> {
  const client = await one<ClientRow>(env.DB, 'SELECT * FROM clients WHERE id = ?1', clientId);
  const site = await one<SiteRow>(env.DB, 'SELECT * FROM sites WHERE id = ?1', siteId);
  if (!client || !site) throw new Error(`client/site not found: ${clientId}/${siteId}`);
  const vc = await one<{ content: string }>(
    env.DB,
    'SELECT content FROM voice_cards WHERE client_id = ?1 AND active = 1 ORDER BY version DESC LIMIT 1',
    clientId
  );
  return {
    env, runId, clientId, siteId, client, site,
    voice: vc ? JSON.parse(vc.content) as VoiceCardContent : null,
  };
}

export function wpSiteOf(ctx: AgentCtx, appPassword: string) {
  return { url: ctx.site.wp_url, username: ctx.site.wp_username, appPassword };
}

/** SYSTEM prompt = Brand Voice Card (versioned) + Global SEO Rules. */
export function systemFromVoice(voice: VoiceCardContent | null): string {
  const rules = [
    'GLOBAL SEO RULES:',
    '- Return strict JSON only. No markdown, no extra text.',
    '- Title < 60 chars, focus keyword near the start.',
    '- Description 120-155 chars, keyword + one clear CTA.',
    '- Never invent a price, testimonial, rating or claim that is not in the Voice Card or the page itself.',
    '- Use only internal links from the list provided.',
    '- If the facts are missing, return {"needs_info": "..."} instead of guessing.',
  ].join('\n');
  if (!voice) return rules;
  const own = voice.client_prompt?.trim()
    ? [
        "CLIENT'S OWN PROMPT (written by the client about their business and how they like to sound. Follow it where it",
        'does not conflict with the agency prompt or the GLOBAL SEO RULES, which both outrank it):',
        voice.client_prompt.trim(),
      ].join('\n')
    : '';
  const standing = voice.global_prompt?.trim()
    ? [
        'CLIENT GLOBAL PROMPT (standing instructions from the agency for every piece of work for this client:',
        'titles, descriptions, posts and reports. Follow them closely. Where they conflict with the GLOBAL SEO RULES',
        'below, the GLOBAL SEO RULES win):',
        voice.global_prompt.trim(),
      ].join('\n')
    : '';
  const card = [
    'BRAND VOICE CARD (versioned — follow exactly):',
    `- Business & services: ${voice.business}. Services: ${voice.services.join(', ')}`,
    `- Cities served: ${voice.cities.join(', ')}`,
    `- Audience: ${voice.audience}. Do NOT sell to: ${voice.not_audience}`,
    `- Tone: ${voice.tone}`,
    `- Words and phrases to use: ${(voice.words_to_use ?? []).join(', ') || '(none)'}`,
    `- Banned words (never use): ${voice.banned_words.join(', ') || '(none)'}`,
    `- Competitors never to mention: ${voice.competitors_never_mention.join(', ') || '(none)'}`,
    `- Claims/prices never to invent: ${voice.claims_never_invent.join(', ') || '(none)'}`,
    `- Real proof (only facts supplied by the client): ${voice.proof.join(' | ') || '(none supplied)'}`,
    `- Good copy examples: ${voice.good_examples.join(' | ') || '(none)'}`,
    `- Bad copy examples to avoid: ${voice.bad_examples.join(' | ') || '(none)'}`,
    `- Real customer questions: ${voice.real_questions.join(' | ') || '(none)'}`,
  ].join('\n');
  return [card, own, standing, rules].filter(Boolean).join('\n\n');
}

export async function startStep(env: Env, runId: string, agent: AgentName): Promise<string> {
  const id = newId('step');
  await insert(env.DB, 'run_steps', { id, run_id: runId, agent, status: 'started', created_at: nowIso() });
  return id;
}

export async function finishStep(
  env: Env, stepId: string, outcome: 'done' | 'failed' | 'skipped',
  info: { model?: string | null; tokensIn?: number; tokensOut?: number; costPaise?: number; detail?: string | null }
): Promise<void> {
  await exec(
    env.DB,
    'UPDATE run_steps SET status=?2, model=?3, tokens_in=?4, tokens_out=?5, cost_paise=?6, detail=?7 WHERE id=?1',
    stepId, outcome, info.model ?? null, info.tokensIn ?? 0, info.tokensOut ?? 0, info.costPaise ?? 0,
    info.detail ? info.detail.slice(0, 8000) : null
  );
}

export async function logAgent(
  env: Env, clientId: string, runId: string | null, agent: AgentName | 'you',
  action: string, before: string | null, after: string | null, costPaise: number,
  status: 'done' | 'awaiting_approval' | 'approved' | 'rejected' | 'failed' | 'paused' | 'alert'
): Promise<void> {
  await insert(env.DB, 'agent_logs', {
    id: newId('log'), client_id: clientId, run_id: runId, agent, action,
    before_val: before?.slice(0, 2000) ?? null, after_val: after?.slice(0, 2000) ?? null,
    cost_paise: costPaise, status, created_at: nowIso(),
  });
}

export async function saveArtifact(
  env: Env, clientId: string, runId: string | null,
  type: 'keyword_map' | 'content_calendar' | 'audit' | 'report', title: string, content: unknown
): Promise<string> {
  const id = newId('art');
  await insert(env.DB, 'artifacts', {
    id, client_id: clientId, run_id: runId, type, title,
    content: typeof content === 'string' ? content : JSON.stringify(content, null, 2),
    created_at: nowIso(),
  });
  return id;
}

export async function addRunCost(env: Env, runId: string, costPaise: number): Promise<void> {
  if (costPaise <= 0) return;
  await exec(env.DB, 'UPDATE runs SET cost_paise = cost_paise + ?2 WHERE id = ?1', runId, costPaise);
}

/** Decrypt the site's WP app password (AES-GCM, key in Workers Secrets). Never log it. */
export async function wpSite(ctx: AgentCtx): Promise<WpSite> {
  if (!ctx.site.wp_app_password_enc) throw new Error('site has no app password stored yet');
  if (!ctx.env.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY secret not configured');
  const { decryptSecret } = await import('../crypto');
  return {
    url: ctx.site.wp_url,
    username: ctx.site.wp_username,
    appPassword: await decryptSecret(ctx.site.wp_app_password_enc, ctx.env.ENCRYPTION_KEY),
    seo: effectiveSeoPlugin(await getSettings(ctx.env, ctx.clientId)),
  };
}

