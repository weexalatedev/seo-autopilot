// Skills: one-click SEO actions, and the Playground that runs them from plain sentences.
// Every skill acts only on the client it was called for. Skills that change WordPress never
// write directly: they create approvals, which follow the client's automation mode
// (Off refuses, Approve first waits, Auto-apply publishes). AI calls go through runAi, so the
// client's daily and monthly caps and kill switch apply.

import type { Env } from './types';
import type { Actor } from './auth';
import { isAgencyRole } from './auth';
import { insert, many, nowIso, one } from './db';
import { newId } from './ids';
import { runAi, AiError } from './ai';
import { CapExceededError, KillSwitchError, monthlySpendPaise, dailySpendPaise } from './caps';
import { loadCtx, systemFromVoice, type AgentCtx } from './agents/common';
import { latestAuditPages, linkCandidates, runOnPageAgent } from './agents/onpage';
import type { LitePage } from './agents/auditor';
import { validateMetaDraft } from './agents/meta';
import { autoApplyOne, modeFor } from './automation';
import { startRun } from './pipeline';
import { seoOverview } from './seo-data';
import { analyticsDetail } from './analytics-detail';
import { auditSinglePage, CHECKS } from './seo-audit';
import { demoPages, isDemo } from './wp';
import { BUILDER_LABEL } from './onpage';

export type SkillId =
  | 'seo_summary' | 'site_audit' | 'page_audit' | 'meta_rewrite' | 'keyword_ideas'
  | 'internal_links' | 'onpage_fix' | 'blog_draft' | 'competitor_check' | 'traffic_summary';

export interface SkillDef {
  id: SkillId;
  name: string;
  desc: string;
  input: 'none' | 'page' | 'url' | 'topic' | 'page_or_url';
  /** Uses the AI, so it spends from the client's caps. */
  ai: boolean;
  /** What it can change: nothing, an approval that may change WordPress, or a background run. */
  changes: 'nothing' | 'wordpress' | 'run';
  example: string;
}

export const SKILLS: SkillDef[] = [
  { id: 'seo_summary', name: 'SEO health check', desc: 'Your SEO score and the issues that matter most right now.', input: 'none', ai: false, changes: 'nothing', example: "How's my SEO doing?" },
  { id: 'page_audit', name: 'Audit a page', desc: 'Checks one page: headings, title and description, alt text, links, length and readability.', input: 'page_or_url', ai: false, changes: 'nothing', example: 'Audit the home page' },
  { id: 'site_audit', name: 'Run a full site audit', desc: 'Scans the whole site again and updates the score. Takes a minute or two.', input: 'none', ai: false, changes: 'run', example: 'Run a full audit' },
  { id: 'meta_rewrite', name: 'Rewrite title and description', desc: 'Three better search titles and descriptions for a page. Pick one to send for approval.', input: 'page', ai: true, changes: 'wordpress', example: 'Rewrite the title for the AMC plans page' },
  { id: 'onpage_fix', name: 'Fix on-page issues', desc: 'Fixes headings, image alt text, the opening paragraph and internal links on a page.', input: 'page', ai: true, changes: 'wordpress', example: 'Fix the headings and alt text on the rental page' },
  { id: 'internal_links', name: 'Suggest internal links', desc: 'Which of your other pages this page should link to.', input: 'page', ai: false, changes: 'nothing', example: 'Suggest internal links for the service page' },
  { id: 'keyword_ideas', name: 'Keyword ideas', desc: 'Search terms worth targeting, based on your services, cities and what Google already shows you for.', input: 'topic', ai: true, changes: 'nothing', example: 'Keyword ideas for generator rental' },
  { id: 'blog_draft', name: 'Draft a blog post', desc: 'Writes a draft post on a topic in your brand voice. It waits as a draft for approval.', input: 'topic', ai: true, changes: 'run', example: 'Write a blog post about monsoon generator care' },
  { id: 'competitor_check', name: 'Check a competitor page', desc: "Looks at a competitor's page: title, headings, length and structure, next to yours.", input: 'url', ai: false, changes: 'nothing', example: 'Check https://competitor.com/generator-service' },
  { id: 'traffic_summary', name: 'Traffic summary', desc: 'Clicks, impressions and visits for the last 28 days, with your top pages and searches.', input: 'none', ai: false, changes: 'nothing', example: 'How much traffic did we get this month?' },
];

export const SKILL_BY_ID = new Map(SKILLS.map((s) => [s.id, s]));
export const HOURLY_LIMIT = 30;

export type Block =
  | { type: 'text'; text: string }
  | { type: 'score'; score: number; label?: string; categories?: Record<string, number | null> }
  | { type: 'kv'; items: { label: string; value: string }[] }
  | { type: 'list'; items: string[] }
  | { type: 'table'; headers: string[]; rows: (string | number)[][] }
  | { type: 'issues'; items: { label: string; severity: string; fix: string; detail?: string | null; count?: number }[] }
  | { type: 'options'; page_id: number; page_title: string; items: { title: string; description: string; focus_keyword?: string }[] }
  | { type: 'link'; label: string; href: string };

export interface SkillInput { page_id?: number; url?: string; topic?: string; apply?: { title: string; description: string; focus_keyword?: string } }

export interface SkillResult {
  id?: string;
  skill: SkillId;
  status: 'done' | 'failed' | 'refused';
  title: string;
  summary: string;
  blocks: Block[];
  cost_paise: number;
  approval?: { id: string; state: 'pending' | 'applied' | 'failed' };
  run_id?: string;
}

export interface Caller { actor: Actor; label: string }

const agencyCaller = (a: Actor) => a.kind === 'master' || isAgencyRole(a.role);

/** Can this caller run this skill? Viewers only run free skills that change nothing. */
export function canRun(a: Actor, def: SkillDef): { ok: true } | { ok: false; why: string } {
  if (agencyCaller(a) || a.role === 'client_owner') return { ok: true };
  if (a.role === 'client_viewer') {
    if (def.ai || def.changes !== 'nothing') return { ok: false, why: 'View-only logins can run checks, but only the account owner can run skills that use AI or change the site.' };
    return { ok: true };
  }
  return { ok: false, why: 'not allowed' };
}

const refuse = (skill: SkillId, title: string, why: string): SkillResult => ({ skill, status: 'refused', title, summary: why, blocks: [], cost_paise: 0 });

// ---------- helpers ----------

const norm = (u: string) => u.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '').toLowerCase();
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./i, '').toLowerCase(); } catch { return ''; } };

export function findPage(pages: LitePage[], siteUrl: string, input: { page_id?: number; url?: string }): LitePage | null {
  if (input.page_id) return pages.find((p) => p.id === input.page_id) ?? null;
  if (input.url) {
    const want = norm(input.url);
    return pages.find((p) => norm(p.link) === want) ?? (want === norm(siteUrl) ? pages.find((p) => norm(p.link) === norm(siteUrl)) ?? null : null);
  }
  return null;
}

/** A public URL we may fetch for a competitor check: https, a real hostname, no private addresses. */
export function safePublicUrl(raw: string): URL | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[')) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|corp|intranet|test|invalid|example)$/.test(h)) return null;
  return u;
}

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'user-agent': 'SEO-Pilot-Check/1.0 (+https://seo.weexalate.com)', accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`the page answered ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (type && !type.includes('html')) throw new Error('that address is not a web page');
  const text = await res.text();
  return text.slice(0, 1_500_000);
}

const sevRank: Record<string, number> = { error: 0, warning: 1, notice: 2 };
const sevWord: Record<string, string> = { error: 'Critical', warning: 'Warning', notice: 'Notice' };

function pageAuditBlocks(r: ReturnType<typeof auditSinglePage>): Block[] {
  const s = r.stats;
  const items = r.findings
    .map((f) => ({ f, c: CHECKS[f.check] }))
    .filter((x) => x.c)
    .sort((a, b) => sevRank[a.c.severity] - sevRank[b.c.severity])
    .map(({ f, c }) => ({ label: c.label, severity: c.severity, fix: c.fix, detail: f.detail ?? null }));
  const blocks: Block[] = [
    { type: 'score', score: r.score, label: 'Page score', categories: { technical: r.technical, onpage: r.onpage, content: r.content } },
    { type: 'kv', items: [
      { label: 'Words', value: String(s.words) },
      { label: 'H1 headings', value: String(s.h1) },
      { label: 'Images missing alt text', value: `${s.images_no_alt} of ${s.images}` },
      { label: 'Internal / external links', value: `${s.links_internal} / ${s.links_external}` },
      { label: 'Readability', value: s.readability == null ? 'Too short to score' : `${Math.round(s.readability)} (Flesch)` },
      { label: 'Built with', value: s.builder ? BUILDER_LABEL[s.builder as keyof typeof BUILDER_LABEL] ?? s.builder : 'WordPress editor' },
    ] },
  ];
  if (items.length) blocks.push({ type: 'issues', items });
  else blocks.push({ type: 'text', text: 'No issues found on this page.' });
  if (!s.body_editable) blocks.push({ type: 'text', text: `This page is built with ${BUILDER_LABEL[s.builder as keyof typeof BUILDER_LABEL] ?? 'a page builder'}, so agents only change its title and search snippet, never its body.` });
  return blocks;
}

async function aiSkill(ctx: AgentCtx, runId: string, user: string, data: Record<string, unknown>, maxTokens = 1200) {
  return runAi(ctx.env, ctx.clientId, runId, 'skill', { system: systemFromVoice(ctx.voice), user: `${user}\nDATA (JSON): ${JSON.stringify(data)}`, data, maxTokens });
}

function spendError(e: unknown): string | null {
  if (e instanceof KillSwitchError) return 'AI is switched off for this account right now (kill switch is on).';
  if (e instanceof CapExceededError) return `This account has reached its ${e.message.includes('daily') ? 'daily' : 'monthly'} AI spending limit, so AI skills are paused until it resets.`;
  return null;
}

// ---------- the skills ----------

export async function runSkill(env: Env, clientId: string, skill: SkillId, input: SkillInput, caller: Caller, source: 'skill' | 'playground' = 'skill', prompt: string | null = null): Promise<SkillResult> {
  const def = SKILL_BY_ID.get(skill);
  if (!def) return refuse(skill, 'Unknown skill', 'That skill does not exist.');
  const allowed = canRun(caller.actor, def);
  const id = newId('sk');
  let out: SkillResult;
  if (!allowed.ok) out = refuse(skill, def.name, allowed.why);
  else {
    const recent = await one<{ n: number }>(env.DB, "SELECT COUNT(*) AS n FROM skill_runs WHERE client_id = ?1 AND created_at > ?2", clientId, new Date(Date.now() - 3600_000).toISOString());
    if ((recent?.n ?? 0) >= HOURLY_LIMIT) out = refuse(skill, def.name, `This account has run ${HOURLY_LIMIT} skills in the last hour. Try again a little later.`);
    else {
      try { out = await dispatch(env, clientId, def, input, id); }
      catch (e) {
        const why = spendError(e);
        out = why ? refuse(skill, def.name, why)
          : { skill, status: 'failed', title: def.name, summary: `That didn't work: ${String(e instanceof Error ? e.message : e).slice(0, 200)}`, blocks: [], cost_paise: 0 };
      }
    }
  }
  out.id = id;
  await insert(env.DB, 'skill_runs', {
    id, client_id: clientId, source, skill, prompt: prompt?.slice(0, 500) ?? null, input_json: JSON.stringify(input ?? {}),
    output_json: JSON.stringify(out).slice(0, 60_000), status: out.status, cost_paise: out.cost_paise,
    approval_id: out.approval?.id ?? null, run_by: caller.label, created_at: nowIso(),
  });
  return out;
}

async function dispatch(env: Env, clientId: string, def: SkillDef, input: SkillInput, skillRunId: string): Promise<SkillResult> {
  const site = await one<{ id: string; wp_url: string }>(env.DB, 'SELECT id, wp_url FROM sites WHERE client_id = ?1', clientId);
  if (!site) return refuse(def.id, def.name, 'Connect the WordPress site first.');
  const pagesFor = () => latestAuditPages(env, clientId);
  const needPage = async () => {
    const pages = await pagesFor();
    if (!pages.length) return { pages, page: null, why: 'Run a full site audit first, so I know the pages on this site.' };
    const page = findPage(pages, site.wp_url, input);
    return { pages, page, why: page ? '' : 'Pick a page from this site.' };
  };

  switch (def.id) {
    case 'seo_summary': {
      const o = await seoOverview(env, clientId);
      if (!o.audited) return { skill: def.id, status: 'done', title: def.name, summary: 'No audit yet. Run a full site audit to get a score.', blocks: [], cost_paise: 0 };
      const top = o.issues.slice(0, 6);
      return {
        skill: def.id, status: 'done', title: def.name,
        summary: `Your SEO score is ${o.score} out of 100, with ${o.counts.error} critical issues and ${o.counts.warning} warnings across ${o.pages_scanned} pages.`,
        blocks: [
          { type: 'score', score: o.score, label: 'Site score', categories: o.categories },
          top.length ? { type: 'issues', items: top.map((g) => ({ label: g.label, severity: g.severity, fix: g.fix, count: g.count })) } : { type: 'text', text: 'No issues found.' },
        ],
        cost_paise: 0,
      };
    }

    case 'site_audit': {
      const runId = await startRun(env, { clientId, type: 'audit', triggeredBy: 'manual' });
      return { skill: def.id, status: 'done', title: def.name, summary: 'The audit has started. The score updates on SEO health when it finishes, usually within two minutes.', blocks: [], cost_paise: 0, run_id: runId };
    }

    case 'page_audit': {
      let url = input.url?.trim();
      let wpType: 'page' | 'post' = 'page';
      let keyword: string | null = null;
      if (input.page_id || url) {
        const pages = await pagesFor();
        const p = findPage(pages, site.wp_url, input);
        if (p) { url = p.link; wpType = p.wp_type; keyword = p.focus_keyword; }
      }
      if (!url) return refuse(def.id, def.name, 'Pick a page or paste its address.');
      const demo = isDemo(env, site.wp_url);
      if (!demo && hostOf(url) !== hostOf(site.wp_url)) return refuse(def.id, def.name, 'That address is not on this site. Use "Check a competitor page" for other sites.');
      let html: string;
      if (demo) {
        const d = demoPages().find((p) => norm(p.link) === norm(url!)) ?? demoPages()[0];
        html = `<html lang="en"><head><title>${d.meta_title ?? d.title}</title><meta name="description" content="${d.meta_description ?? ''}"><link rel="canonical" href="${d.link}"><meta name="viewport" content="width=device-width"></head><body><h1>${d.title}</h1>${d.html ?? d.content}</body></html>`;
        url = d.link; keyword = keyword ?? d.focus_keyword;
      } else {
        const safe = safePublicUrl(url.startsWith('http') ? url : `https://${url}`);
        if (!safe) return refuse(def.id, def.name, 'That address can\'t be checked. Use the full https address of the page.');
        html = await fetchHtml(safe.toString());
      }
      const r = auditSinglePage(html, url, site.wp_url, keyword, wpType);
      return { skill: def.id, status: 'done', title: `Page audit: ${r.title || url}`, summary: `This page scores ${r.score} out of 100 with ${r.findings.length} thing${r.findings.length === 1 ? '' : 's'} to fix.`, blocks: pageAuditBlocks(r), cost_paise: 0 };
    }

    case 'competitor_check': {
      const safe = input.url ? safePublicUrl(input.url) : null;
      if (!safe) return refuse(def.id, def.name, 'Paste the full https address of a public page, like https://example.com/page.');
      if (hostOf(safe.toString()) === hostOf(site.wp_url)) return refuse(def.id, def.name, 'That page is on this site. Use "Audit a page" instead.');
      const html = await fetchHtml(safe.toString());
      const r = auditSinglePage(html, safe.toString(), safe.origin, input.topic ?? null, 'page');
      const s = r.stats;
      const ours = (await pagesFor()).filter((p) => p.stats);
      const avgWords = ours.length ? Math.round(ours.reduce((a, p) => a + (p.stats?.words ?? 0), 0) / ours.length) : null;
      return {
        skill: def.id, status: 'done', title: `Competitor: ${safe.hostname}`,
        summary: `${safe.hostname} scores ${r.score} on the same checks.${avgWords != null ? ` Their page has ${s.words} words, against ${avgWords} on an average page of yours.` : ''}`,
        blocks: [
          { type: 'kv', items: [
            { label: 'Title', value: r.title || '(none)' },
            { label: 'Words', value: String(s.words) },
            { label: 'Headings', value: `${s.h1} H1, ${s.headings.length} in total` },
            { label: 'Images', value: `${s.images} (${s.images_no_alt} without alt text)` },
            { label: 'Links', value: `${s.links_internal} internal, ${s.links_external} external` },
          ] },
          ...(s.headings.length ? [{ type: 'list' as const, items: s.headings.slice(0, 12).map((h) => `H${h.level}: ${h.text}`) }] : []),
          { type: 'score', score: r.score, label: 'Their score on our checks' },
        ],
        cost_paise: 0,
      };
    }

    case 'traffic_summary': {
      const d = await analyticsDetail(env, clientId, 28);
      if (d.gsc.status !== 'ok' && d.ga4.status !== 'ok') {
        return { skill: def.id, status: 'done', title: def.name, summary: 'Search Console and Google Analytics are not connected for this site yet, so there is no traffic data to show.', blocks: [], cost_paise: 0 };
      }
      const pct = (a: number, b: number) => (b ? `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%` : 'new');
      const items: { label: string; value: string }[] = [];
      if (d.gsc.totals && d.gsc.prev) {
        items.push({ label: 'Clicks from Google', value: `${d.gsc.totals.clicks.toLocaleString('en-IN')} (${pct(d.gsc.totals.clicks, d.gsc.prev.clicks)})` });
        items.push({ label: 'Impressions', value: `${d.gsc.totals.impressions.toLocaleString('en-IN')} (${pct(d.gsc.totals.impressions, d.gsc.prev.impressions)})` });
        items.push({ label: 'Average position', value: d.gsc.totals.position.toFixed(1) });
      }
      if (d.ga4.totals && d.ga4.prev) items.push({ label: 'Website visits', value: `${d.ga4.totals.sessions.toLocaleString('en-IN')} (${pct(d.ga4.totals.sessions, d.ga4.prev.sessions)})` });
      const blocks: Block[] = [{ type: 'kv', items }];
      if (d.gsc.queries?.length) blocks.push({ type: 'table', headers: ['Search', 'Clicks', 'Position'], rows: d.gsc.queries.slice(0, 5).map((q) => [q.key, q.clicks, q.position.toFixed(1)]) });
      return { skill: def.id, status: 'done', title: def.name, summary: `Last 28 days, ${d.range.start} to ${d.range.end}, compared with the 28 days before.`, blocks, cost_paise: 0 };
    }

    case 'internal_links': {
      const { pages, page, why } = await needPage();
      if (!page) return refuse(def.id, def.name, why);
      const c = linkCandidates(page, pages, 6);
      return {
        skill: def.id, status: 'done', title: `Internal links for ${page.title}`,
        summary: c.length ? `These ${c.length} pages fit best as links from "${page.title}". "Fix on-page issues" can add them for you.` : 'No good matches among your other pages yet.',
        blocks: c.length ? [{ type: 'table', headers: ['Link to', 'Address'], rows: c.map((x) => [x.anchor, x.url]) }] : [],
        cost_paise: 0,
      };
    }

    case 'keyword_ideas': {
      const ctx = await loadCtx(env, clientId, site.id, skillRunId);
      const d = await analyticsDetail(env, clientId, 28).catch(() => null);
      const data = {
        skill: 'keyword_ideas', topic: input.topic ?? '', services: ctx.voice?.services ?? [], cities: ctx.voice?.cities ?? [],
        queries: (d?.gsc.queries ?? []).map((q) => q.key).slice(0, 10), business: ctx.voice?.business ?? ctx.client.name, count: 8,
      };
      const ai = await aiSkill(ctx, skillRunId, `Suggest 8 search keywords this business could rank for${input.topic ? ` about "${input.topic}"` : ''}. Use the services, cities and existing queries given. Return {"keywords":[{"keyword":string,"intent":"local"|"commercial"|"informational"|"existing","why":string}]}. Plain words, no invented facts.`, data);
      const kws: any[] = Array.isArray(ai.json.keywords) ? ai.json.keywords.slice(0, 12) : [];
      return {
        skill: def.id, status: 'done', title: def.name, summary: `${kws.length} keyword ideas${input.topic ? ` for "${input.topic}"` : ''}.`,
        blocks: [{ type: 'table', headers: ['Keyword', 'Intent', 'Why'], rows: kws.map((k) => [String(k.keyword ?? ''), String(k.intent ?? ''), String(k.why ?? '')]) }],
        cost_paise: ai.costPaise,
      };
    }

    case 'meta_rewrite': {
      const mode = await modeFor(env, clientId, 'meta');
      const { page, why } = await needPage();
      if (!page) return refuse(def.id, def.name, why);
      const ctx = await loadCtx(env, clientId, site.id, skillRunId);
      if (input.apply) {
        if (mode === 'off') return refuse(def.id, def.name, 'Title and description changes are switched off for this account in Automation.');
        const v = validateMetaDraft({ post_id: page.id, ...input.apply }, ctx.voice?.banned_words ?? []);
        if (!v.ok) return refuse(def.id, def.name, `That option can't be used: ${v.reason}.`);
        const dup = await one(env.DB, "SELECT id FROM approvals WHERE client_id=?1 AND kind='meta' AND post_id=?2 AND status='pending'", clientId, page.id);
        if (dup) return refuse(def.id, def.name, 'This page already has a title change waiting for approval.');
        const aprId = newId('apr');
        await insert(env.DB, 'approvals', {
          id: aprId, client_id: clientId, site_id: site.id, run_id: null, kind: 'meta', post_id: page.id, post_title: page.title,
          before_json: JSON.stringify({ title: page.meta_title, description: page.meta_description, focus_keyword: page.focus_keyword }),
          after_json: JSON.stringify(v.draft), status: 'pending', created_at: nowIso(),
        });
        const state = await autoApplyOne(env, clientId, aprId, 'meta', page.id);
        return {
          skill: def.id, status: 'done', title: def.name,
          summary: state === 'applied' ? `The new title and description are live on "${page.title}". You can undo it from Changes.` : state === 'failed' ? 'It was saved for approval, but applying it to WordPress failed. It is waiting in Approvals.' : `Sent for approval. It changes "${page.title}" once approved.`,
          blocks: [{ type: 'kv', items: [{ label: 'Title', value: v.draft.title }, { label: 'Description', value: v.draft.description }] }],
          cost_paise: 0, approval: { id: aprId, state: state === 'applied' ? 'applied' : state === 'failed' ? 'failed' : 'pending' },
        };
      }
      const ai = await aiSkill(ctx, skillRunId,
        'Write 3 options for this page\'s search title (under 60 characters) and meta description (120 to 155 characters). Use the focus keyword once if set. Return {"options":[{"title":string,"description":string,"focus_keyword":string}]}.',
        { skill: 'meta_rewrite', count: 3, page: { title: page.title, url: page.link, current_title: page.meta_title, current_description: page.meta_description, focus_keyword: page.focus_keyword, excerpt: page.content.slice(0, 600) }, services: ctx.voice?.services ?? [], cities: ctx.voice?.cities ?? [] });
      const options = (Array.isArray(ai.json.options) ? ai.json.options : []).slice(0, 3)
        .map((o: any) => ({ title: String(o?.title ?? ''), description: String(o?.description ?? ''), focus_keyword: o?.focus_keyword ? String(o.focus_keyword) : undefined }))
        .filter((o: { title: string; description: string }) => o.title && o.description);
      return {
        skill: def.id, status: 'done', title: `New titles for ${page.title}`,
        summary: mode === 'off' ? 'Here are some options. Title changes are switched off in Automation, so they can\'t be sent to the site.' : 'Pick one to send. It follows this account\'s approval setting.',
        blocks: [
          { type: 'kv', items: [{ label: 'Current title', value: page.meta_title ?? '(none)' }, { label: 'Current description', value: page.meta_description ?? '(none)' }] },
          { type: 'options', page_id: page.id, page_title: page.title, items: options },
        ],
        cost_paise: ai.costPaise,
      };
    }

    case 'onpage_fix': {
      const mode = await modeFor(env, clientId, 'onpage');
      if (mode === 'off') return refuse(def.id, def.name, 'On-page changes are switched off for this account in Automation.');
      const { pages, page, why } = await needPage();
      if (!page) return refuse(def.id, def.name, why);
      const ctx = await loadCtx(env, clientId, site.id, skillRunId);
      const r = await runOnPageAgent(ctx, pages, { onlyPageId: page.id, limit: 1 });
      if (!r.approvalIds.length) {
        return { skill: def.id, status: 'done', title: def.name, summary: r.notes[0] ?? `Nothing on "${page.title}" needs an on-page fix right now.`, blocks: r.notes.slice(1).map((t) => ({ type: 'text' as const, text: t })), cost_paise: r.ai.costPaise ?? 0 };
      }
      const aprId = r.approvalIds[0];
      const apr = await one<{ after_json: string }>(env.DB, 'SELECT after_json FROM approvals WHERE id = ?1', aprId);
      const lines: string[] = apr ? (JSON.parse(apr.after_json).lines ?? []) : [];
      const state = await autoApplyOne(env, clientId, aprId, 'onpage', page.id);
      return {
        skill: def.id, status: 'done', title: `On-page fixes for ${page.title}`,
        summary: state === 'applied' ? 'These fixes are live. You can undo them from Changes.' : state === 'failed' ? 'Saved for approval, but applying to WordPress failed. It is waiting in Approvals.' : 'Sent for approval. Nothing changes on the site until it is approved.',
        blocks: [{ type: 'list', items: lines }, ...r.notes.map((t) => ({ type: 'text' as const, text: t }))],
        cost_paise: r.ai.costPaise ?? 0, approval: { id: aprId, state: state === 'applied' ? 'applied' : state === 'failed' ? 'failed' : 'pending' },
      };
    }

    case 'blog_draft': {
      const mode = await modeFor(env, clientId, 'content');
      if (mode === 'off') return refuse(def.id, def.name, 'New posts are switched off for this account in Automation.');
      const topic = (input.topic ?? '').trim().slice(0, 160);
      if (topic.length < 4) return refuse(def.id, def.name, 'Say what the post should be about.');
      const runId = await startRun(env, { clientId, type: 'content', triggeredBy: 'manual', payload: { topic } });
      return {
        skill: def.id, status: 'done', title: def.name,
        summary: mode === 'auto' ? `Writing a post about "${topic}". It publishes on its own when ready, because this account is set to auto-apply.` : `Writing a post about "${topic}". It will wait in Approvals as a draft when ready, usually within a few minutes.`,
        blocks: [], cost_paise: 0, run_id: runId,
      };
    }
  }
}

// ---------- usage and history ----------

export async function skillUsage(env: Env, clientId: string) {
  const c = await one<{ ai_cap_monthly: number; ai_cap_daily: number; kill_switch: number }>(env.DB, 'SELECT ai_cap_monthly, ai_cap_daily, kill_switch FROM clients WHERE id = ?1', clientId);
  const month = await monthlySpendPaise(env.DB, clientId);
  const today = await dailySpendPaise(env.DB, clientId);
  const runs = await one<{ n: number; cost: number }>(env.DB, "SELECT COUNT(*) AS n, COALESCE(SUM(cost_paise),0) AS cost FROM skill_runs WHERE client_id = ?1 AND created_at >= ?2", clientId, new Date(Date.now() - 30 * 86400_000).toISOString());
  return {
    month_paise: month, month_cap_paise: c?.ai_cap_monthly ?? 0, today_paise: today, day_cap_paise: c?.ai_cap_daily ?? 0,
    kill_switch: !!c?.kill_switch, skill_runs_30d: runs?.n ?? 0, skill_cost_30d_paise: runs?.cost ?? 0,
  };
}

export async function skillHistory(env: Env, clientId: string, limit = 20) {
  const rows = await many<{ id: string; source: string; skill: string; prompt: string | null; status: string; cost_paise: number; run_by: string; created_at: string; output_json: string }>(
    env.DB, 'SELECT id, source, skill, prompt, status, cost_paise, run_by, created_at, output_json FROM skill_runs WHERE client_id = ?1 ORDER BY created_at DESC LIMIT ?2', clientId, limit);
  return rows.map((r) => {
    let out: Partial<SkillResult> = {};
    try { out = JSON.parse(r.output_json); } catch { /* ignore */ }
    return { id: r.id, source: r.source, skill: r.skill, prompt: r.prompt, status: r.status, cost_paise: r.cost_paise, run_by: r.run_by, created_at: r.created_at, title: out.title ?? r.skill, summary: out.summary ?? '' };
  });
}

// ---------- Playground: plain sentences to skills ----------

export interface Routed { skill: SkillId; input: SkillInput }

const URL_RE = /\bhttps?:\/\/[^\s<>"')]+/i;

function pageFromText(text: string, pages: LitePage[], siteUrl: string): LitePage | null {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9/ -]/g, ' ').replace(/\s+/g, ' ')} `;
  if (/\b(home ?page|homepage|home)\b/.test(t)) {
    const home = pages.find((p) => norm(p.link) === norm(siteUrl)) ?? pages.find((p) => /^home$/i.test(p.title.trim()));
    if (home) return home;
  }
  let best: { p: LitePage; n: number } | null = null;
  for (const p of pages) {
    const title = p.title.toLowerCase().replace(/[^a-z0-9 -]/g, ' ').replace(/\s+/g, ' ').trim();
    const slug = p.slug.replace(/-/g, ' ');
    for (const cand of [title, slug]) {
      if (cand.length >= 3 && t.includes(` ${cand} `) && (!best || cand.length > best.n)) best = { p, n: cand.length };
    }
    // Partial: most of the title's longer words appear.
    const ws = title.split(' ').filter((w) => w.length > 3);
    if (ws.length >= 2) {
      const hit = ws.filter((w) => t.includes(` ${w}`)).length;
      if (hit >= Math.max(2, Math.ceil(ws.length * 0.6)) && (!best || hit * 4 > best.n)) best = { p, n: hit * 4 };
    }
  }
  return best?.p ?? null;
}

const after = (text: string, words: RegExp) => {
  const m = text.match(words);
  return m ? text.slice((m.index ?? 0) + m[0].length).replace(/^[\s:,-]+/, '').replace(/[?.!]+$/, '').trim() : '';
};

/** Plain-words router. Returns null when it can't tell which skill is meant. */
export function routeText(text: string, pages: LitePage[], siteUrl: string): Routed | null {
  const t = text.toLowerCase();
  const url = text.match(URL_RE)?.[0]?.replace(/[.,]+$/, '');
  const page = url ? findPage(pages, siteUrl, { url }) : pageFromText(text, pages, siteUrl);
  const pageInput: SkillInput = page ? { page_id: page.id } : url ? { url } : {};
  const ours = url ? hostOf(url) === hostOf(siteUrl) : true;

  if (url && !ours) return { skill: 'competitor_check', input: { url, topic: after(text, /\b(for|keyword)\b/i) || undefined } };
  if (/\b(blog|article|post)\b/.test(t) && /\b(write|draft|create|make|new)\b/.test(t)) {
    const topic = after(text, /\b(about|on|for|titled|called)\b/i) || after(text, /\b(blog post|article|post)\b/i);
    return { skill: 'blog_draft', input: { topic } };
  }
  if (/\bkeywords?\b/.test(t)) return { skill: 'keyword_ideas', input: { topic: after(text, /\b(for|about|on|around)\b/i) || undefined } };
  if (/\binternal links?\b/.test(t) && /\b(suggest|which|what|ideas|find|recommend)\b/.test(t)) return { skill: 'internal_links', input: pageInput };
  if (/\b(alt text|alt tags?|headings?|h1|on-?page|internal links?|intro|opening paragraph)\b/.test(t) && /\b(fix|add|improve|update|repair|sort)\b/.test(t)) return { skill: 'onpage_fix', input: pageInput };
  if (/\b(title|meta|description|snippet)\b/.test(t) && /\b(rewrite|improve|better|fix|new|change|write|update)\b/.test(t)) return { skill: 'meta_rewrite', input: pageInput };
  if (/\b(traffic|clicks?|impressions?|visitors?|visits|sessions|analytics|search console)\b/.test(t)) return { skill: 'traffic_summary', input: {} };
  if (/\b(audit|check|scan|analy[sz]e|review)\b/.test(t)) {
    if (page || url) return { skill: 'page_audit', input: pageInput };
    if (/\b(site|website|whole|full|everything|all pages)\b/.test(t)) return { skill: 'site_audit', input: {} };
  }
  if (/\b(score|health|how('s| is| are)? (my|our|the) (seo|site|website)|doing|issues|problems|summary|overview)\b/.test(t)) return { skill: 'seo_summary', input: {} };
  return null;
}

export function helpText(): string {
  return 'I can run these for this site: ' + SKILLS.map((s) => `"${s.example}"`).join(', ') + '.';
}

export async function playground(env: Env, clientId: string, text: string, caller: Caller): Promise<{ reply: string; result: SkillResult | null; routed: Routed | null }> {
  const clean = text.trim().slice(0, 600);
  if (!clean) return { reply: helpText(), result: null, routed: null };
  const site = await one<{ id: string; wp_url: string }>(env.DB, 'SELECT id, wp_url FROM sites WHERE client_id = ?1', clientId);
  if (!site) return { reply: 'Connect the WordPress site first, then I can work on it.', result: null, routed: null };
  const pages = await latestAuditPages(env, clientId);
  let routed = routeText(clean, pages, site.wp_url);

  // When the plain-words router can't tell, ask the AI to pick (only with a real model; it costs a little).
  const realAi = env.AI_MOCK !== '1' && !!(env.ANTHROPIC_API_KEY || env.CLINE_API_KEY);
  const mayUseAi = caller.actor.role !== 'client_viewer';
  if (!routed && realAi && mayUseAi) {
    try {
      const ai = await runAi(env, clientId, null, 'router', {
        system: 'You route a website owner\'s request to one SEO skill. Reply with JSON only.',
        user: `Skills: ${JSON.stringify(SKILLS.map((s) => ({ id: s.id, does: s.desc, input: s.input })))}
Pages on the site: ${JSON.stringify(pages.slice(0, 60).map((p) => ({ id: p.id, title: p.title })))}
Request: ${JSON.stringify(clean)}
Return {"skill": one id from the list or null, "page_id": number|null, "url": string|null, "topic": string|null}. Pick null when nothing fits.`,
        maxTokens: 200,
      });
      const j = ai.json as Record<string, unknown>;
      if (typeof j.skill === 'string' && SKILL_BY_ID.has(j.skill as SkillId)) {
        const input: SkillInput = {};
        if (typeof j.page_id === 'number' && pages.some((p) => p.id === j.page_id)) input.page_id = j.page_id;
        if (typeof j.url === 'string') input.url = j.url;
        if (typeof j.topic === 'string') input.topic = j.topic;
        routed = { skill: j.skill as SkillId, input };
      }
    } catch (e) {
      if (!(e instanceof AiError) && !spendError(e)) throw e;
    }
  }
  if (!routed) return { reply: `I'm not sure which action you mean. ${helpText()}`, result: null, routed: null };
  const result = await runSkill(env, clientId, routed.skill, routed.input, caller, 'playground', clean);
  return { reply: result.summary, result, routed };
}
