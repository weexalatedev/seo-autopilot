// AGENT 03b — On-page Agent: fixes what sits inside a page, not just its SEO title.
// Per page it can: turn extra H1s into H2s, close up skipped heading levels, write alt text
// for images that have none, rewrite the opening paragraph so it uses the focus keyword,
// add two or three internal links on phrases already in the text, and propose a clearer
// page title (the H1 most themes show).
// Output becomes approvals of kind 'onpage', governed by the client's on-page mode, with
// a change log and one-click undo. Pages built with a page builder only get title changes.

import { runAi } from '../ai';
import { insert, many, nowIso, one } from '../db';
import { newId } from '../ids';
import { applyOnPageOps, cleanOps, describeOps, hasOps, hashText, type OnPageOps, type PageStats } from '../onpage';
import { BUILDER_LABEL } from '../onpage';
import { hasBannedWord, hasInventedPrice } from '../validate';
import { getPageRaw } from '../wp';
import { logAgent, systemFromVoice, wpSite, type AgentCtx } from './common';
import type { AiInfo } from '../types';
import type { LitePage } from './auditor';

const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 3));

/** Other pages worth linking to from this one, by shared words in their titles. */
export function linkCandidates(page: LitePage, pages: LitePage[], n = 12): { url: string; anchor: string }[] {
  const mine = words(`${page.title} ${page.content.slice(0, 1500)}`);
  return pages
    .filter((p) => p.id !== page.id && p.link && p.title)
    .map((p) => ({ p, s: [...words(p.title)].filter((w) => mine.has(w)).length }))
    .sort((a, b) => b.s - a.s || (a.p.wp_type === 'page' ? -1 : 1))
    .slice(0, n)
    .map(({ p }) => ({ url: p.link, anchor: p.title }));
}

/** Does this page have anything the on-page agent can fix? */
export function needsOnPage(stats: PageStats | undefined, focusKeyword: string | null): boolean {
  if (!stats) return false;
  if (!stats.body_editable) return !!focusKeyword;
  return stats.h1 > 1 || !stats.heading_order_ok || stats.images_no_alt > 0 || stats.links_internal === 0
    || (!!focusKeyword && !!stats.first_paragraph && !stats.first_paragraph.toLowerCase().includes(focusKeyword.toLowerCase()));
}

export interface OnPageDraftResult { drafted: number; skipped: number; notes: string[]; approvalIds: string[]; ai: AiInfo }

export async function runOnPageAgent(
  ctx: AgentCtx,
  pages: LitePage[],
  opts: { limit?: number; onlyPageId?: number } = {}
): Promise<OnPageDraftResult> {
  const out: OnPageDraftResult = { drafted: 0, skipped: 0, notes: [], approvalIds: [], ai: {} };
  const pending = new Set((await many<{ post_id: number }>(
    ctx.env.DB, "SELECT post_id FROM approvals WHERE client_id = ?1 AND kind = 'onpage' AND status = 'pending'", ctx.clientId
  )).map((r) => r.post_id));
  let cands = pages.filter((p) => (opts.onlyPageId ? p.id === opts.onlyPageId : needsOnPage(p.stats, p.focus_keyword)));
  if (opts.onlyPageId && !cands.length) { out.notes.push('That page is not in the latest audit. Run an audit first.'); return out; }
  cands = cands.filter((p) => {
    if (pending.has(p.id)) { out.skipped++; out.notes.push(`"${p.title}" already has on-page changes waiting for approval.`); return false; }
    return true;
  });
  cands.sort((a, b) => (a.wp_type === b.wp_type ? 0 : a.wp_type === 'page' ? -1 : 1));
  cands = cands.slice(0, opts.limit ?? 5);
  if (!cands.length) return out;

  const site = await wpSite(ctx);
  const city = ctx.voice?.cities?.[0] ?? '';
  const raws = new Map<number, { raw: string; title: string }>();
  for (const p of cands) {
    try { raws.set(p.id, await getPageRaw(ctx.env, site, p.id, p.wp_type)); }
    catch (e) { out.skipped++; out.notes.push(`Could not read "${p.title}": ${String(e).slice(0, 120)}`); }
  }
  const work = cands.filter((p) => raws.has(p.id));
  if (!work.length) return out;

  const data = {
    pages: work.map((p) => ({
      id: p.id,
      title: p.title,
      focus_keyword: p.focus_keyword,
      body_editable: p.stats?.body_editable !== false,
      first_paragraph: p.stats?.first_paragraph ?? '',
      images: p.stats?.body_editable === false ? [] : (p.stats?.images_no_alt_src ?? []),
      candidates: p.stats?.links_internal ? [] : linkCandidates(p, pages),
      city,
    })),
  };
  const ai = await runAi(ctx.env, ctx.clientId, ctx.runId, 'onpage', {
    system: systemFromVoice(ctx.voice),
    user: `Propose on-page fixes for each page listed. One job only: on-page edits.
Return {"results":[{"post_id":number,"title":string|null,"alt_text":[{"src":string,"alt":string}],"intro":string|null,"internal_links":[{"anchor":string,"url":string}]}]}.
Rules:
- alt_text: one short plain description (under 100 characters) for each image src given, using the page topic. Never stuff keywords.
- intro: only when the focus keyword is missing from first_paragraph. Rewrite that paragraph in 40 to 90 words, keep every fact in it, add the focus keyword once naturally, invent nothing.
- internal_links: up to 2, only urls from candidates. anchor MUST be a phrase that already appears word for word in first_paragraph or the page title topic; leave empty when unsure.
- title: only when the focus keyword is set and missing from the page title; under 70 characters, plain, no pipes. Otherwise null.
- When body_editable is false, return only title.
DATA (JSON): ${JSON.stringify(data)}`,
    data,
    maxTokens: 2500,
  });
  out.ai = { model: ai.model, tokensIn: ai.tokensIn, tokensOut: ai.tokensOut, costPaise: ai.costPaise };
  const results: any[] = Array.isArray(ai.json.results) ? ai.json.results : [];
  const banned = ctx.voice?.banned_words ?? [];

  for (const p of work) {
    const r = results.find((x) => x?.post_id === p.id) ?? {};
    const editable = p.stats?.body_editable !== false;
    const allowedUrls = new Set(data.pages.find((d) => d.id === p.id)?.candidates.map((c) => c.url) ?? []);
    const ops: OnPageOps = cleanOps({
      ...r,
      internal_links: Array.isArray(r.internal_links) ? r.internal_links.filter((l: any) => allowedUrls.has(l?.url)) : [],
    }, editable);
    if (editable && (p.stats?.h1 ?? 0) > 1) ops.demote_extra_h1 = true;
    if (editable && p.stats && !p.stats.heading_order_ok) ops.fix_heading_order = true;
    if (ops.title && p.focus_keyword && !ops.title.toLowerCase().includes(p.focus_keyword.toLowerCase())) delete ops.title;
    const text = `${ops.title ?? ''} ${ops.intro ?? ''} ${(ops.alt_text ?? []).map((a) => a.alt).join(' ')}`;
    const bad = hasBannedWord(text, banned);
    if (bad || hasInventedPrice(ops.intro ?? '')) {
      out.skipped++;
      await logAgent(ctx.env, ctx.clientId, ctx.runId, 'onpage', `Needs info: ${p.title}`, null, bad ? `banned word: ${bad}` : 'possible invented price or claim', 0, 'alert');
      continue;
    }
    const cur = raws.get(p.id)!;
    const preview = editable ? applyOnPageOps(cur.raw, ops) : { changed: false, applied: [] as string[], skipped: [] as string[], content: cur.raw };
    // Drop links that can't be placed, so the approval shows only what will happen.
    if (ops.internal_links) {
      ops.internal_links = ops.internal_links.filter((l) => preview.applied.some((a) => a.startsWith(`Linked "${l.anchor}"`)));
      if (!ops.internal_links.length) delete ops.internal_links;
    }
    if (ops.intro && !preview.applied.includes('Rewrote the opening paragraph')) delete ops.intro;
    if (ops.demote_extra_h1 && !preview.applied.some((a) => a.includes('extra H1'))) delete ops.demote_extra_h1;
    if (ops.fix_heading_order && !preview.applied.some((a) => a.includes('skipped heading'))) delete ops.fix_heading_order;
    if (ops.alt_text && !preview.applied.some((a) => a.startsWith('Added alt text'))) delete ops.alt_text;
    if (ops.title === cur.title) delete ops.title;
    if (!hasOps(ops)) {
      out.skipped++;
      if (!editable && p.stats?.builder) out.notes.push(`"${p.title}" is built with ${BUILDER_LABEL[p.stats.builder]}, so only its title can be changed, and it already looks fine.`);
      continue;
    }
    const id = newId('apr');
    await insert(ctx.env.DB, 'approvals', {
      id, client_id: ctx.clientId, site_id: ctx.siteId, run_id: ctx.runId,
      kind: 'onpage', post_id: p.id, post_title: p.title,
      before_json: JSON.stringify({ title: cur.title, raw_hash: hashText(cur.raw), first_paragraph: p.stats?.first_paragraph ?? '' }),
      after_json: JSON.stringify({
        ops, lines: describeOps(ops), title: ops.title ?? cur.title, wp_type: p.wp_type, link: p.link,
        body_editable: editable, builder: p.stats?.builder ?? null,
      }),
      status: 'pending', created_at: nowIso(),
    });
    out.drafted++;
    out.approvalIds.push(id);
    await logAgent(ctx.env, ctx.clientId, ctx.runId, 'onpage', `Drafted on-page fixes for /${p.slug}`, null, describeOps(ops).join(' · ').slice(0, 500), Math.round(ai.costPaise / Math.max(work.length, 1)), 'awaiting_approval');
  }
  return out;
}

/** Latest audit pages for a client (used when there is no run). */
export async function latestAuditPages(env: AgentCtx['env'], clientId: string): Promise<LitePage[]> {
  const row = await one<{ content: string }>(env.DB, "SELECT content FROM artifacts WHERE client_id = ?1 AND type = 'audit' ORDER BY created_at DESC LIMIT 1", clientId);
  if (!row) return [];
  try { return (JSON.parse(row.content).pages ?? []) as LitePage[]; } catch { return []; }
}
