// AGENT 05 — Reporter: pulls GSC weekly, writes the client report in plain language
// (what we fixed, what moved, what's next), stores a PDF in R2. Runs weekly, Fri.

import { runAi } from '../ai';
import { analyticsSummary, refreshAnalytics } from '../analytics';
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

export async function runReporter(ctx: AgentCtx): Promise<{ pdfKey: string | null; delta: string; ai: AiInfo; pulled: Awaited<ReturnType<typeof refreshAnalytics>> | null }> {
  // Pull fresh Search Console + GA4 numbers first (each is skipped quietly when not connected).
  const pulled = await refreshAnalytics(ctx.env, ctx.clientId).catch(() => null);
  const a = await analyticsSummary(ctx.env, ctx.clientId);
  const current: GscSnapshotLike | null = a.gsc.latest;
  const prior: GscSnapshotLike | null = a.gsc.baseline && a.gsc.latest !== a.gsc.baseline ? a.gsc.baseline : a.gsc.previous;
  const baseline = a.gsc.baseline;
  const ga4Now = a.ga4.latest;
  const ga4Prior = a.ga4.baseline && a.ga4.latest !== a.ga4.baseline ? a.ga4.baseline : a.ga4.previous;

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
  const ga4 = ga4Now ? {
    sessions: ga4Now.sessions, sessionsPrior: ga4Prior?.sessions ?? null,
    organicSessions: ga4Now.organic_sessions, organicPrior: ga4Prior?.organic_sessions ?? null,
    organicPct: ga4Prior ? pct(ga4Now.organic_sessions, ga4Prior.organic_sessions) : null,
    keyEvents: ga4Now.key_events, keyEventsPrior: ga4Prior?.key_events ?? null,
    engagementRate: Math.round((ga4Now.engagement_rate ?? 0) * 100),
  } : null;

  const ai = await runAi(ctx.env, ctx.clientId, ctx.runId, 'report', {
    system: systemFromVoice(ctx.voice),
    user: `Write this week's client report. Plain language, no jargon, no promises about rankings.
- Say what we fixed (from the agent log), what moved (from the data), what we're doing next.
- If data is flat or missing, say so honestly.
- GA4 numbers (visits, leads) are optional; use them only when present.
DATA (JSON): ${JSON.stringify({ client: ctx.client.name, delta, ga4 })}`,
    data: { client: ctx.client.name, delta, ga4 },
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
    { text: delta.hasData ? 'Source: Google Search Console, last 28 days.' : 'GSC not connected yet — baseline pending.', gap: 14 },
    ...(ga4 ? [{ text: `Organic visits ${ga4.organicSessions}${ga4.organicPrior !== null ? ` vs ${ga4.organicPrior} (${ga4.organicPct}%)` : ''} · Leads/key events ${ga4.keyEvents}${ga4.keyEventsPrior !== null ? ` vs ${ga4.keyEventsPrior}` : ''} · Engagement ${ga4.engagementRate}%`, gap: 14 }, { text: 'Source: Google Analytics 4, last 28 days.', gap: 24 }] : [{ text: '', gap: 10 }]),
    { text: 'Every fix in this report was approved by a human before it went live.' },
  ]);
  const key = `reports/${ctx.client.slug}/${new Date().toISOString().slice(0, 10)}-${reportId}.pdf`;
  await ctx.env.REPORTS.put(key, pdf);
  // Keep the PDF's location with the report so the agency and the client portal can download it.
  await exec(ctx.env.DB, 'UPDATE artifacts SET content = ?2 WHERE id = ?1', reportId,
    JSON.stringify({ ...ai.json, pdf_key: key, numbers: { gsc: delta, ga4 }, sources: pulled }));

  await logAgent(
    ctx.env, ctx.clientId, ctx.runId, 'reporter',
    'Weekly Search Console + GA4 pull and client report',
    prior ? `impressions ${prior.impressions}, clicks ${prior.clicks}` : 'no baseline yet',
    `Impressions ${delta.impressionsPct >= 0 ? '+' : ''}${delta.impressionsPct}% vs prior 28d`,
    ai.costPaise, 'done'
  );
  return {
    pulled,
    pdfKey: key, delta: `impressions ${delta.impressionsPct}% · clicks ${delta.clicksPct}%`,
    ai: { model: ai.model, tokensIn: ai.tokensIn, tokensOut: ai.tokensOut, costPaise: ai.costPaise },
  };
}
