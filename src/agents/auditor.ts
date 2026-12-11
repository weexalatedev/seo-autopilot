// AGENT 01 — Auditor: pulls posts and pages through the WordPress REST API, checks each one
// (titles, descriptions, headings, images, links, content depth, readability), reads the live
// site for crawl and index signals and Google PageSpeed, then scores the site and every page.
// Returns a checklist, not prose. No model is needed for the checks themselves.

import { listContent, type WpPage } from '../wp';
import { analyzeHtml, detectBuilder } from '../onpage';
import { collectSignals, scoreAudit, type AuditPage, type AuditResult } from '../seo-audit';
import { newId } from '../ids';
import { nowIso } from '../db';
import { logAgent, saveArtifact, wpSite, type AgentCtx } from './common';

/** Old-style issue list, still used by the meta agent to pick pages. */
export interface AuditIssue { pageId: number; page: string; issues: string[] }

/** What the audit artifact keeps for each page (the full HTML stays out of storage). */
export type LitePage = Omit<WpPage, 'html' | 'raw'> & { stats?: AuditPage['stats'] };

export function toAuditPages(pages: WpPage[], siteUrl: string): AuditPage[] {
  return pages.map((p) => {
    const stats = analyzeHtml(p.html ?? p.content, siteUrl);
    const b = stats.builder ?? detectBuilder(p.raw ?? '');
    if (b) { stats.builder = b; stats.body_editable = false; }
    return {
      id: p.id, wp_type: p.wp_type, title: p.title, link: p.link, slug: p.slug,
      meta_title: p.meta_title, meta_description: p.meta_description, focus_keyword: p.focus_keyword, stats,
    };
  });
}

/** Pages first (they carry most search traffic for local businesses), then recent posts. */
export function samplePages(pages: AuditPage[], n = 6): AuditPage[] {
  return [...pages].sort((a, b) => (a.wp_type === b.wp_type ? 0 : a.wp_type === 'page' ? -1 : 1)).slice(0, n);
}

export function legacyIssues(result: AuditResult): AuditIssue[] {
  return result.pages
    .filter((p) => p.findings.length)
    .map((p) => ({ pageId: p.id, page: p.title, issues: p.findings.map((f) => f.check) }));
}

export async function runAuditor(ctx: AgentCtx): Promise<{ pages: LitePage[]; issues: AuditIssue[]; summary: Record<string, number>; result: AuditResult }> {
  const wpPages = await listContent(ctx.env, await wpSite(ctx));
  const siteUrl = ctx.site.wp_url;
  const auditPages = toAuditPages(wpPages, siteUrl);
  const sample = samplePages(auditPages);
  const { site, live } = await collectSignals(ctx.env, siteUrl, sample.map((p) => p.link));
  for (const p of auditPages) p.live = live.get(p.link) ?? null;
  const result = scoreAudit(auditPages, site);
  const issues = legacyIssues(result);
  const summary = { scanned: result.pages_scanned, score: result.score, errors: result.counts.error, warnings: result.counts.warning, notices: result.counts.notice };

  const statsById = new Map(auditPages.map((p) => [p.id, p.stats]));
  const lite: LitePage[] = wpPages.map(({ html: _h, raw: _r, ...p }) => ({ ...p, content: p.content.slice(0, 1500), stats: statsById.get(p.id) }));
  const { pages: _omit, ...seo } = result;
  await saveArtifact(ctx.env, ctx.clientId, ctx.runId, 'audit', `Site audit — ${new Date().toISOString().slice(0, 10)}`, { summary, issues, pages: lite, seo });
  await saveScores(ctx, result);

  const top = result.issues.slice(0, 3).map((g) => `${g.label} (${g.count})`).join(', ');
  await logAgent(
    ctx.env, ctx.clientId, ctx.runId, 'auditor',
    `Scanned ${summary.scanned} pages · SEO score ${result.score}`,
    null,
    top || 'no issues found',
    0, 'done'
  );
  return { pages: lite, issues, summary, result };
}

async function saveScores(ctx: AgentCtx, r: AuditResult): Promise<void> {
  const now = nowIso();
  const sql = `INSERT INTO seo_scores (id, client_id, run_id, scope, page_id, url, title, wp_type, score, technical, onpage, content, performance, issues_json, stats_json, created_at)
               VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)`;
  const stmts = [
    ctx.env.DB.prepare(sql).bind(
      newId('sc'), ctx.clientId, ctx.runId, 'site', null, ctx.site.wp_url, null, null, r.score,
      r.categories.technical, r.categories.onpage, r.categories.content, r.categories.performance,
      JSON.stringify(r.site_findings), JSON.stringify({ counts: r.counts, speed: r.speed, pages: r.pages_scanned }), now
    ),
    ...r.pages.map((p) => ctx.env.DB.prepare(sql).bind(
      newId('sc'), ctx.clientId, ctx.runId, 'page', p.id, p.url, p.title, p.wp_type, p.score,
      p.technical, p.onpage, p.content, null, JSON.stringify(p.findings), JSON.stringify(p.stats), now
    )),
  ];
  for (let i = 0; i < stmts.length; i += 50) await ctx.env.DB.batch(stmts.slice(i, i + 50));
}
