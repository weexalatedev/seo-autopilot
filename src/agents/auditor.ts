// AGENT 01 — Auditor: pulls posts/pages via WP REST API and returns a CHECKLIST,
// not prose. Runs weekly, Mon 9 AM IST. No model needed for the checks themselves.

import { listContent, type WpPage } from '../wp';
import { logAgent, saveArtifact, wpSite, type AgentCtx } from './common';


export interface AuditIssue { pageId: number; page: string; issues: string[] }

export function auditPages(pages: WpPage[]): { issues: AuditIssue[]; summary: Record<string, number> } {
  const byTitle = new Map<string, number>();
  for (const p of pages) byTitle.set(p.title.toLowerCase(), (byTitle.get(p.title.toLowerCase()) ?? 0) + 1);

  const issues: AuditIssue[] = [];
  const summary = { scanned: pages.length, missing_description: 0, missing_title: 0, duplicate_title: 0, missing_focus_keyword: 0, missing_alt: 0, thin_content: 0 };
  for (const p of pages) {
    const found: string[] = [];
    if (!p.meta_title || p.meta_title.length < 15) { found.push('missing_or_short_title'); summary.missing_title++; }
    if (!p.meta_description) { found.push('missing_meta_description'); summary.missing_description++; }
    else if (p.meta_description.length < 120 || p.meta_description.length > 155) found.push('meta_description_length');
    if (!p.focus_keyword) { found.push('missing_focus_keyword'); summary.missing_focus_keyword++; }
    if ((byTitle.get(p.title.toLowerCase()) ?? 0) > 1) { found.push('duplicate_title'); summary.duplicate_title++; }
    const imgs = p.content.match(/<img[^>]*>/gi) ?? [];
    const noAlt = imgs.filter((t) => !/alt\s*=/.test(t)).length;
    if (noAlt > 0) { found.push(`missing_alt_text_x${noAlt}`); summary.missing_alt += noAlt; }
    if (p.content.length < 200) { found.push('thin_content'); summary.thin_content++; }
    if (found.length) issues.push({ pageId: p.id, page: p.title || p.slug, issues: found });
  }
  return { issues, summary };
}

export async function runAuditor(ctx: AgentCtx): Promise<{ pages: WpPage[]; issues: AuditIssue[]; summary: Record<string, number> }> {
  const pages = await listContent(ctx.env, await wpSite(ctx));
  const { issues, summary } = auditPages(pages);
  await saveArtifact(ctx.env, ctx.clientId, ctx.runId, 'audit', `Site audit — ${new Date().toISOString().slice(0, 10)}`, { summary, issues, pages });
  await logAgent(
    ctx.env, ctx.clientId, ctx.runId, 'auditor',
    `Scanned ${summary.scanned} pages`,
    null,
    Object.entries(summary).filter(([k, v]) => k !== 'scanned' && v > 0).map(([k, v]) => `${k}: ${v}`).join(', ') || 'no gaps found',
    0, 'done'
  );
  return { pages, issues, summary };
}

