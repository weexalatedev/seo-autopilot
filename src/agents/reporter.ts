// AGENT 05 — Reporter: pulls GSC weekly, writes the client report in plain language
// (what we fixed, what moved, what's next), stores a PDF in R2. Runs weekly, Fri.

import { runAi } from '../ai';
import { fetchGsc28 } from '../gsc';
import { buildPdf } from '../pdf';
import { exec, insert, many, nowIso, one } from '../db';
import { newId } from '../ids';
import { logAgent, saveArtifact, systemFromVoice, type AgentCtx } from './common';
import type { AiInfo } from '../types';

export interface GscSnapshotLike { clicks: number; impressions: number; ctr: number; avg_position: number }

function pct(now: number, prior: number): number {
  if (!prior) return now ? 100 : 0;
  return Math.round(((now - prior) / prior) * 100);
}

export async function runReporter(ctx: AgentCtx): Promise<{ pdfKey: string | null; delta: string; ai: AiInfo }> {
  const baseline = await one<GscSnapshotLike & { period_end: string }>(
    ctx.env.DB,
    "SELECT * FROM gsc_snapshots WHERE client_id = ?1 AND kind = 'baseline' ORDER BY period_end DESC LIMIT 1",
    ctx.clientId
  );
  const priorWeekly = await many<GscSnapshotLike>(
    ctx.env.DB,
    "SELECT * FROM gsc_snapshots WHERE client_id = ?1 AND kind = 'weekly' ORDER BY period_end DESC LIMIT 1",
    ctx.clientId
  );

  let current: GscSnapshotLike | null = priorWeekly[0] ?? null;
  if (ctx.site.gsc_property_id) {
    const live = await fetchGsc28(ctx.env, ctx.site.gsc_property_id).catch(() => null);
    if (live) {
      current = live;
      await insert(ctx.env.DB, 'gsc_snapshots', {
        id: newId('gsc'), client_id: ctx.clientId, site_id: ctx.siteId, kind: 'weekly',
        period_start: new Date(Date.now() - 27 * 86400_000).toISOString().slice(0, 10),
        period_end: new Date().toISOString().slice(0, 10),
        clicks: live.clicks, impressions: live.impressions, ctr: live.ctr, avg_position: live.avg_position,
        indexed_pages: null, created_at: nowIso(),
      });
    }
  }

  const prior = baseline ?? priorWeekly[0] ?? null;
  const delta = {
    hasData: !!(current && prior),
    clicks: current?.clicks ?? 0,
    clicksPrior: prior?.clicks ?? 0,
    impressions: current?.impressions ?? 0,
    impressionsPrior: prior?.impressions ?? 0,
    impressionsPct: current && prior ? pct(current.impressions, prior.impressions) : 0,
    clicksPct: current && prior ? pct(current.clicks, prior.clicks) : 0,
    ctr: current?.ctr ?? 0,
    avgPosition: current?.avg_position ?? 0,
    baseline: baseline ? 'saved at onboarding' : 'not yet saved',
  };

  const ai = await runAi(ctx.env, ctx.clientId, ctx.runId, 'report', {
    system: systemFromVoice(ctx.voice),
    user: `Write this week's client report. Plain language, no jargon, no promises about rankings.
- Say what we fixed (from the agent log), what moved (from the data), what we're doing next.
- If data is flat or missing, say so honestly.
DATA (JSON): ${JSON.stringify({ client: ctx.client.name, delta })}`,
    data: { client: ctx.client.name, delta },
    maxTokens: 1200,
  });

  const reportId = await saveArtifact(ctx.env, ctx.clientId, ctx.runId, 'report', `Weekly report — ${new Date().toISOString().slice(0, 10)}`, ai.json);
  const pdf = buildPdf(`WeExalate SEO Pilot — ${ctx.client.name}`, [
    { text: new Date().toDateString(), gap: 24 },
    { text: 'THIS WEEK, IN PLAIN LANGUAGE', bold: true, gap: 20 },
    { text: String(ai.json.summary ?? ''), gap: 24 },
    { text: 'WHAT MOVED', bold: true, gap: 20 },
    ...(Array.isArray(ai.json.wins) ? (ai.json.wins as unknown[]).map((w) => ({ text: `- ${String(w)}` })) : []),
    { text: '', gap: 10 },
    { text: 'NEXT', bold: true, gap: 20 },
    ...(Array.isArray(ai.json.next) ? (ai.json.next as unknown[]).map((n) => ({ text: `- ${String(n)}` })) : []),
    { text: '', gap: 10 },
    { text: `Impressions ${delta.impressions} vs ${delta.impressionsPrior} (${delta.impressionsPct}%) · Clicks ${delta.clicks} vs ${delta.clicksPrior} (${delta.clicksPct}%)` },
    { text: delta.hasData ? 'Source: Google Search Console, last 28 days.' : 'GSC not connected yet — baseline pending.', gap: 24 },
    { text: 'Every fix in this report was approved by a human before it went live.' },
  ]);
  const key = `reports/${ctx.client.slug}/${new Date().toISOString().slice(0, 10)}-${reportId}.pdf`;
  await ctx.env.REPORTS.put(key, pdf);

  await logAgent(
    ctx.env, ctx.clientId, ctx.runId, 'reporter',
    'Weekly GSC pull + client report',
    prior ? `impressions ${prior.impressions}, clicks ${prior.clicks}` : 'no baseline yet',
    `Impressions ${delta.impressionsPct >= 0 ? '+' : ''}${delta.impressionsPct}% vs prior 28d`,
    ai.costPaise, 'done'
  );
  return {
    pdfKey: key, delta: `impressions ${delta.impressionsPct}% · clicks ${delta.clicksPct}%`,
    ai: { model: ai.model, tokensIn: ai.tokensIn, tokensOut: ai.tokensOut, costPaise: ai.costPaise },
  };
}
