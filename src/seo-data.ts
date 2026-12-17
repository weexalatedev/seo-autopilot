// Read side of the SEO audit: the latest scores, grouped issues, page detail and score history.
// Everything comes from seo_scores rows that each audit writes.

import type { Env } from './types';
import { many, one } from './db';
import { CHECKS, type Finding } from './seo-audit';

interface ScoreRow {
  id: string; run_id: string | null; scope: 'site' | 'page'; page_id: number | null; url: string; title: string | null; wp_type: string | null;
  score: number; technical: number | null; onpage: number | null; content: number | null; performance: number | null;
  issues_json: string; stats_json: string; created_at: string;
}

const parse = <T>(s: string | null | undefined, d: T): T => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

export function explain(f: Finding) {
  const c = CHECKS[f.check];
  return {
    check: f.check, detail: f.detail ?? null,
    label: c?.label ?? f.check, severity: c?.severity ?? 'notice', category: c?.category ?? 'technical', fixer: c?.fixer ?? 'manual', fix: c?.fix ?? '',
  };
}

const SEV_ORDER = { error: 0, warning: 1, notice: 2 } as const;

export async function seoOverview(env: Env, clientId: string) {
  const site = await one<ScoreRow>(env.DB, "SELECT * FROM seo_scores WHERE client_id = ?1 AND scope = 'site' ORDER BY created_at DESC LIMIT 1", clientId);
  const history = await many<{ score: number; technical: number; onpage: number; content: number; performance: number | null; created_at: string }>(
    env.DB, "SELECT score, technical, onpage, content, performance, created_at FROM seo_scores WHERE client_id = ?1 AND scope = 'site' ORDER BY created_at DESC LIMIT 26", clientId);
  if (!site) return { audited: false as const, history: [] };

  const pageRows = site.run_id
    ? await many<ScoreRow>(env.DB, "SELECT * FROM seo_scores WHERE client_id = ?1 AND scope = 'page' AND run_id = ?2 ORDER BY score ASC", clientId, site.run_id)
    : await many<ScoreRow>(env.DB, "SELECT * FROM seo_scores WHERE client_id = ?1 AND scope = 'page' AND created_at = ?2 ORDER BY score ASC", clientId, site.created_at);

  // Group findings across pages, site findings first.
  const groups = new Map<string, ReturnType<typeof explain> & { count: number; pages: { id: number; title: string; url: string }[] }>();
  for (const f of parse<Finding[]>(site.issues_json, [])) {
    const e = explain(f);
    groups.set(f.check, { ...e, count: 1, pages: [] });
  }
  for (const p of pageRows) {
    for (const f of parse<Finding[]>(p.issues_json, [])) {
      const g = groups.get(f.check) ?? { ...explain(f), count: 0, pages: [] };
      g.count++;
      if (g.pages.length < 25) g.pages.push({ id: p.page_id!, title: p.title ?? p.url, url: p.url });
      groups.set(f.check, g);
    }
  }
  const issues = [...groups.values()].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || b.count - a.count);
  const counts = { error: 0, warning: 0, notice: 0 };
  for (const g of issues) counts[g.severity] += g.count;
  const stats = parse<any>(site.stats_json, {});

  return {
    audited: true as const,
    at: site.created_at,
    score: site.score,
    categories: { technical: site.technical, onpage: site.onpage, content: site.content, performance: site.performance },
    counts,
    speed: stats.speed ?? null,
    pages_scanned: pageRows.length,
    issues,
    pages: pageRows.map((p) => {
      const st = parse<any>(p.stats_json, {});
      return {
        id: p.page_id, title: p.title, url: p.url, wp_type: p.wp_type, score: p.score,
        issues: parse<Finding[]>(p.issues_json, []).length, words: st.words ?? null,
        builder: st.builder ?? null, body_editable: st.body_editable !== false,
      };
    }),
    history: history.reverse(),
  };
}

export async function seoPage(env: Env, clientId: string, pageId: number) {
  const rows = await many<ScoreRow>(env.DB,
    "SELECT * FROM seo_scores WHERE client_id = ?1 AND scope = 'page' AND page_id = ?2 ORDER BY created_at DESC LIMIT 26", clientId, pageId);
  if (!rows.length) return null;
  const cur = rows[0];
  const findings = parse<Finding[]>(cur.issues_json, []).map(explain).sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
  return {
    id: pageId, title: cur.title, url: cur.url, wp_type: cur.wp_type, at: cur.created_at,
    score: cur.score, categories: { technical: cur.technical, onpage: cur.onpage, content: cur.content },
    findings, stats: parse<any>(cur.stats_json, {}),
    history: rows.map((r) => ({ score: r.score, created_at: r.created_at })).reverse(),
  };
}
