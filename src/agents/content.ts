// AGENT 04 — Content Agent: outline (Sonnet) → first draft (Haiku) in the client's
// voice, using ONLY facts from the Voice Card. Creates a WP DRAFT post + an approval.
// Never invents prices, testimonials, certifications or case studies.

import { runAi } from '../ai';
import { createDraftPost } from '../wp';
import { insert, nowIso, many } from '../db';
import { newId } from '../ids';
import { logAgent, systemFromVoice, wpSite, type AgentCtx } from './common';
import type { AiInfo } from '../types';

interface CalendarSlot { week: number; title: string; keyword: string; type: string }

export async function runContentAgent(ctx: AgentCtx, opts: { topic?: string } = {}): Promise<{ draftedTitle: string | null; reason?: string; ai: AiInfo }> {
  const topic = opts.topic?.replace(/\s+/g, ' ').trim().slice(0, 140);
  const slot: CalendarSlot | null = topic ? { week: 0, title: topic.replace(/^./, (c) => c.toUpperCase()), keyword: topic.toLowerCase(), type: 'blog' } : await nextSlot(ctx);
  if (!slot) return { draftedTitle: null, reason: 'no content calendar yet, or the calendar is used up for this cycle — run the weekly strategy first', ai: {} };
  return draftSlot(ctx, slot);
}

async function nextSlot(ctx: AgentCtx): Promise<CalendarSlot | null> {
  const cal = await many<{ id: string; content: string }>(
    ctx.env.DB,
    "SELECT id, content FROM artifacts WHERE client_id = ?1 AND type = 'content_calendar' ORDER BY created_at DESC LIMIT 1",
    ctx.clientId
  );
  if (!cal.length) return null;

  const calendar: CalendarSlot[] = (JSON.parse(cal[0].content).calendar ?? []) as CalendarSlot[];
  const existing = await many<{ post_title: string }>(
    ctx.env.DB,
    "SELECT post_title FROM approvals WHERE client_id = ?1 AND kind = 'content' AND status IN ('pending','approved','published')",
    ctx.clientId
  );
  const done = new Set(existing.map((e) => e.post_title.toLowerCase()));
  return calendar.find((s) => s && !done.has((s.title ?? '').toLowerCase())) ?? null;
}

async function draftSlot(ctx: AgentCtx, slot: CalendarSlot): Promise<{ draftedTitle: string | null; reason?: string; ai: AiInfo }> {


  const brief = {
    title: slot.title,
    keyword: slot.keyword,
    type: slot.type,
    services: ctx.voice?.services ?? [],
    cities: ctx.voice?.cities ?? [],
    proof: ctx.voice?.proof ?? [],
    realQuestions: ctx.voice?.real_questions ?? [],
  };

  const outlineAi = await runAi(ctx.env, ctx.clientId, ctx.runId, 'outline', {
    system: systemFromVoice(ctx.voice),
    user: `Write an outline only (no full copy) for this content-calendar slot. Use ONLY facts in the voice card.
DATA (JSON): ${JSON.stringify(brief)}`,
    data: brief,
    maxTokens: 1200,
  });
  const outline = outlineAi.json;

  const fillAi = await runAi(ctx.env, ctx.clientId, ctx.runId, 'content_fill', {
    system: systemFromVoice(ctx.voice),
    user: `Fill this outline into a first draft in the client's voice. Plain, direct, no hype.
- Use ONLY facts from the voice card and outline. If a section lacks facts, write a placeholder question for the client instead of inventing facts.
OUTLINE (JSON): ${JSON.stringify(outline)}`,
    data: { title: outline.title ?? slot.title, outline: outline.outline ?? [], voice: ctx.voice ?? {} },
    maxTokens: 3000,
  });
  const markdown = String(fillAi.json.markdown ?? '');
  if (!markdown.trim()) return { draftedTitle: null, reason: 'model returned empty draft', ai: {} };


  const site = await wpSite(ctx);
  const title = String(outline.title ?? slot.title).slice(0, 120);
  const postId = await createDraftPost(ctx.env, site, {
    title,
    content: markdown.replace(/^# .*\n/, '').replace(/^## /gm, '### '),
    excerpt: `${slot.keyword} — draft by WeExalate SEO Pilot, awaiting approval.`,
  });
  await insert(ctx.env.DB, 'approvals', {
    id: newId('apr'), client_id: ctx.clientId, site_id: ctx.siteId, run_id: ctx.runId,
    kind: 'content', post_id: postId, post_title: title,
    before_json: null,
    after_json: JSON.stringify({ post_id: postId, title, markdown, keyword: slot.keyword, wp_status: 'draft' }),
    status: 'pending', created_at: nowIso(),
  });
  await logAgent(
    ctx.env, ctx.clientId, ctx.runId, 'content',
    `Drafted "${title}" in WordPress (draft)`,
    null, `outline + draft, model ${fillAi.model}`,
    outlineAi.costPaise + fillAi.costPaise, 'awaiting_approval'
  );
  return {
    draftedTitle: title,
    ai: {
      model: `${outlineAi.model} → ${fillAi.model}`,
      tokensIn: outlineAi.tokensIn + fillAi.tokensIn,
      tokensOut: outlineAi.tokensOut + fillAi.tokensOut,
      costPaise: outlineAi.costPaise + fillAi.costPaise,
    },
  };
}

