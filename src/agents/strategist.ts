// AGENT 02 — Strategist: GSC queries + services + audit → keyword map (one focus
// keyword per page, no cannibalisation) + 4-week content calendar. Model: Sonnet.
// Runs monthly + on onboarding.

import { runAi, type AiCallResult } from '../ai';
import { fetchGscTopQueries } from '../gsc';
import { logAgent, saveArtifact, systemFromVoice, type AgentCtx } from './common';
import type { AiInfo } from '../types';
import type { WpPage } from '../wp';

export async function runStrategist(ctx: AgentCtx, pages: WpPage[]): Promise<{ mapCount: number; calendarCount: number; ai: AiInfo }> {

  const queries = ctx.site.gsc_property_id ? await fetchGscTopQueries(ctx.env, ctx.site.gsc_property_id) : null;
  const data = {
    services: ctx.voice?.services ?? [],
    cities: ctx.voice?.cities ?? [],
    audience: ctx.voice?.audience ?? '',
    proof: ctx.voice?.proof ?? [],
    topQueries: queries ?? [],
    pages: pages.map((p) => ({ id: p.id, title: p.title, slug: p.slug, focus_keyword: p.focus_keyword })),
  };
  const ai = await runAi(ctx.env, ctx.clientId, ctx.runId, 'strategy', {
    system: systemFromVoice(ctx.voice),
    user: `Build the keyword map and 4-week content calendar for this client.
Rules:
- One focus keyword per page. No cannibalisation: two pages must never target the same keyword.
- Map each existing page to its focus keyword; add local/service pages for service x city gaps.
- Calendar: 4 slots (blog or local page), each with title + keyword + type.
- Use ONLY services, cities and proof from the voice card. Never invent services or claims.
- When the voice card lists no services, map each existing page to the keyword its own title and slug already target.
Return {"map":[{"focus_keyword":string,"target_url":string,"intent":string,"secondary":[string],"existing_page":string|null}],"calendar":[{"week":number,"title":string,"keyword":string,"type":"blog"|"local"}]}.
DATA (JSON): ${JSON.stringify(data)}`,
    data,
    maxTokens: 2000,
  });
  const map = Array.isArray(ai.json.map) ? ai.json.map : [];
  const calendar = Array.isArray(ai.json.calendar) ? ai.json.calendar : [];
  await saveArtifact(ctx.env, ctx.clientId, ctx.runId, 'keyword_map', `Keyword map — ${new Date().toISOString().slice(0, 10)}`, { map, model: ai.model });
  await saveArtifact(ctx.env, ctx.clientId, ctx.runId, 'content_calendar', `Content calendar — ${new Date().toISOString().slice(0, 10)}`, { calendar, model: ai.model });
  await logAgent(
    ctx.env, ctx.clientId, ctx.runId, 'strategist',
    `Built keyword map (${map.length} targets) + ${calendar.length}-week calendar`,
    null, queries ? `from ${queries.length} GSC queries` : 'no GSC data connected yet — voice card only',
    ai.costPaise, 'done'
  );
  return { mapCount: map.length, calendarCount: calendar.length, ai: { model: ai.model, tokensIn: ai.tokensIn, tokensOut: ai.tokensOut, costPaise: ai.costPaise } };
}

