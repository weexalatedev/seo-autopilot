// AGENT 03 — Meta Agent: titles (<60), descriptions (120-155), slugs, focus keywords,
// FAQ + internal links for up to 10 pages per batch. Strict JSON, schema-validated,
// retried once by the AI layer. Output becomes PENDING APPROVALS — never live edits.

import { runAi } from '../ai';
import { insert, nowIso, one } from '../db';
import { newId } from '../ids';
import { clampTitle, hasBannedWord, hasInventedPrice, normalizeDescription, toSlug } from '../validate';
import { logAgent, systemFromVoice, type AgentCtx } from './common';
import type { AiInfo } from '../types';
import type { AuditIssue } from './auditor';
import type { WpPage } from '../wp';


export interface MetaDraft { post_id: number; title: string; description: string; slug?: string; focus_keyword?: string; faq?: { q: string; a: string }[]; internal_links?: { url: string; anchor: string }[] }

export function validateMetaDraft(d: any, banned: string[]): { ok: true; draft: MetaDraft } | { ok: false; reason: string } {
  if (typeof d?.post_id !== 'number' || typeof d?.title !== 'string' || typeof d?.description !== 'string') {
    return { ok: false, reason: 'missing fields' };
  }
  const bannedHit = hasBannedWord(`${d.title} ${d.description}`, banned);
  if (bannedHit) return { ok: false, reason: `banned word: ${bannedHit}` };
  if (hasInventedPrice(`${d.title} ${d.description}`)) return { ok: false, reason: 'possible invented price/claim' };
  const desc = normalizeDescription(d.description);
  if (!desc) return { ok: false, reason: 'description cannot fit 120-155 chars' };
  return {
    ok: true,
    draft: {
      post_id: d.post_id,
      title: clampTitle(d.title),
      description: desc.text,
      slug: typeof d.slug === 'string' ? toSlug(d.slug) : undefined,
      focus_keyword: typeof d.focus_keyword === 'string' ? d.focus_keyword : undefined,
      faq: Array.isArray(d.faq) ? d.faq.slice(0, 5) : [],
      internal_links: Array.isArray(d.internal_links) ? d.internal_links.slice(0, 5) : [],
    },
  };
}

/** Pick the highest-value pages: audit issues first, fill up to `limit` with gap pages. */
export function pickPages(pages: WpPage[], issues: AuditIssue[], limit = 10): WpPage[] {
  const issueIds = new Set(issues.map((i) => i.pageId));
  const ranked = [...pages].sort((a, b) => {
    const ai = issueIds.has(a.id) ? 0 : 1;
    const bi = issueIds.has(b.id) ? 0 : 1;
    return ai - bi || a.title.localeCompare(b.title);
  });
  return ranked.slice(0, limit);
}

export async function runMetaAgent(
  ctx: AgentCtx,
  pages: WpPage[],
  issues: AuditIssue[],
  links: { url: string; anchor: string }[]
): Promise<{ drafted: number; needsInfo: number; skippedExisting: number; ai: AiInfo }> {

  const candidates = pickPages(pages, issues, 10);

  const data = { pages: candidates.map((p) => ({ id: p.id, title: p.title, extract: p.excerpt, wp_type: p.wp_type })), voice: ctx.voice ?? {}, links };
  const ai = await runAi(ctx.env, ctx.clientId, ctx.runId, 'meta', {
    system: systemFromVoice(ctx.voice),
    user: `Fix meta for each page listed. One job only: meta.
Return {"results":[{"post_id":number,"title":string,"description":string,"focus_keyword":string,"slug":string|null,"faq":[],"internal_links":[]}]}, one entry per page.
Base each title and description on the page's own title and extract; never invent facts.
DATA (JSON): ${JSON.stringify(data)}`,
    data,
    maxTokens: 3000,
  });
  const rawResults = Array.isArray(ai.json.results) ? ai.json.results : [];
  const banned = ctx.voice?.banned_words ?? [];
  let drafted = 0, needsInfo = 0, skippedExisting = 0;

  for (const r of rawResults) {
    const page = candidates.find((p) => p.id === r.post_id);
    if (!page) continue;
    const v = validateMetaDraft(r, banned);
    if (!v.ok) {
      needsInfo++;
      await logAgent(ctx.env, ctx.clientId, ctx.runId, 'meta', `Needs info: ${page.title}`, null, v.reason, 0, 'alert');
      continue;
    }
    const dup = await one(ctx.env.DB, "SELECT id FROM approvals WHERE client_id=?1 AND kind='meta' AND post_id=?2 AND status IN ('pending','published')", ctx.clientId, page.id);
    if (dup) { skippedExisting++; continue; }
    await insert(ctx.env.DB, 'approvals', {
      id: newId('apr'), client_id: ctx.clientId, site_id: ctx.siteId, run_id: ctx.runId,
      kind: 'meta', post_id: page.id, post_title: page.title,
      before_json: JSON.stringify({ title: page.meta_title, description: page.meta_description, focus_keyword: page.focus_keyword }),
      after_json: JSON.stringify(v.draft),
      status: 'pending', created_at: nowIso(),
    });
    drafted++;
    await logAgent(
      ctx.env, ctx.clientId, ctx.runId, 'meta',
      `Drafted meta for /${page.slug}`,
      page.meta_title ? page.meta_title : '(no title)',
      v.draft.title,
      Math.round(ai.costPaise / Math.max(rawResults.length, 1)), 'awaiting_approval'
    );
  }
  return { drafted, needsInfo, skippedExisting, ai: { model: ai.model, tokensIn: ai.tokensIn, tokensOut: ai.tokensOut, costPaise: ai.costPaise } };
}

