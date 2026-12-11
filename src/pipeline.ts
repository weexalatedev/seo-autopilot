// Pipeline: one run = many queue messages, one step at a time, so nothing ever
// hits Workers CPU limits and every step is logged (blueprint §01).
//   full:    audit → strategist → meta → onpage → reporter
//   audit:   audit (score the site and every page, nothing else)
//   content: content (uses the latest calendar, or a topic from the Skills page)
//   report:  reporter
// Every step runs under the site's Durable Object lock. Kill switch / cap hits
// pause the run and raise an alert row — they never silently overspend.

import type { Env, JobMessage, RunType, AgentName } from './types';
import { ensureSchema } from './schema';
import { exec, many, one, nowIso } from './db';
import { newId } from './ids';
import { finishStep, loadCtx, logAgent, startStep } from './agents/common';
import { runAuditor, type AuditIssue, type LitePage } from './agents/auditor';
import { runStrategist } from './agents/strategist';
import { runMetaAgent } from './agents/meta';
import { runOnPageAgent } from './agents/onpage';
import { getSettings } from './settings';
import { runContentAgent } from './agents/content';
import { runReporter } from './agents/reporter';
import { withSiteLock, RunBusyError } from './do';
import { CapExceededError, KillSwitchError } from './caps';
import type { WpPage } from './wp';
import { billingBlock } from './billing';
import { autoApplyRun, modeFor } from './automation';
import { checkAlerts, raiseAlert } from './alerts';
import { measureImpacts } from './impacts';
import { generateRoundup } from './roundup';

const LOCK_MAX_WAIT = 10;

export async function startRun(env: Env, opts: { clientId: string; type: RunType; triggeredBy: 'cron' | 'manual' | 'webhook'; payload?: Record<string, unknown> }): Promise<string> {
  await ensureSchema(env.DB);
  const client = await one<{ id: string; status: string; kill_switch: number }>(
    env.DB, 'SELECT id, status, kill_switch FROM clients WHERE id = ?1', opts.clientId
  );
  if (!client) throw new Error('client not found');
  if (client.kill_switch) throw new Error('kill switch is ON for this client');
  if (client.status !== 'active') throw new Error('client is not active');
  const site = await one<{ id: string }>(env.DB, 'SELECT id FROM sites WHERE client_id = ?1', opts.clientId);
  if (!site) throw new Error('client has no connected site yet');
  const billing = await billingBlock(env, opts.clientId);
  if (billing) throw new Error(billing);
  const runId = newId('run');
  await exec(
    env.DB,
    'INSERT INTO runs (id, client_id, site_id, type, status, triggered_by, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)',
    runId, opts.clientId, site.id, opts.type, 'queued', opts.triggeredBy, nowIso()
  );
  await env.JOBS.send({ kind: 'run.start', runId, clientId: opts.clientId, siteId: site.id, ...(opts.payload ? { payload: opts.payload } : {}) });
  return runId;
}

function agentFor(kind: JobMessage['kind']): AgentName {
  switch (kind) {
    case 'audit': return 'auditor';
    case 'strategist': return 'strategist';
    case 'meta': return 'meta';
    case 'onpage': return 'onpage';
    case 'content': return 'content';
    case 'report': return 'reporter';
    default: return 'auditor';
  }
}

async function enqueue(env: Env, msg: JobMessage, delaySeconds?: number): Promise<void> {
  await env.JOBS.send(msg, delaySeconds ? { delaySeconds } : undefined);
}

export async function handleJob(env: Env, msg: JobMessage): Promise<void> {
  await ensureSchema(env.DB);

  if (msg.kind === 'run.start') {
    await exec(env.DB, "UPDATE runs SET status = 'running', started_at = ?2 WHERE id = ?1", msg.runId, nowIso());
    const run = await one<{ type: RunType }>(env.DB, 'SELECT type FROM runs WHERE id = ?1', msg.runId);
    const first: JobMessage['kind'] = run?.type === 'content' ? 'content' : run?.type === 'report' ? 'report' : 'audit';
    await enqueue(env, { ...msg, kind: first });
    return;
  }

  const lockWait = Number(msg.payload?._lockWait ?? 0);
  try {
    await withSiteLock(env, msg.siteId, `run:${msg.runId}:${msg.kind}`, () => runStep(env, msg));
  } catch (err) {
    if (err instanceof RunBusyError) {
      if (lockWait < LOCK_MAX_WAIT) {
        await enqueue(env, { ...msg, payload: { ...(msg.payload ?? {}), _lockWait: lockWait + 1 } }, 30);
      } else {
        await markRunFailed(env, msg, 'site lock busy for too long');
      }
      return;
    }
    if (err instanceof KillSwitchError || err instanceof CapExceededError) {
      await pauseRun(env, msg, err.message);
      return;
    }
    throw err; // queue-level retry (one retry, then fail + alert)
  }
}

/** Execute one agent step under the site lock. Returns the next kind or null (run done). */
async function runStep(env: Env, msg: JobMessage): Promise<JobMessage['kind'] | null> {
  const run = await one<{ type: RunType }>(env.DB, 'SELECT type FROM runs WHERE id = ?1', msg.runId);
  const ctx = await loadCtx(env, msg.clientId, msg.siteId, msg.runId);
  const stepId = await startStep(env, msg.runId, agentFor(msg.kind));
  let next: JobMessage['kind'] | null = null;
  let detail = '';
  let ai: { model?: string; tokensIn?: number; tokensOut?: number; costPaise?: number } = {};

  try {
    if (msg.kind === 'audit') {
      const { summary } = await runAuditor(ctx);
      detail = JSON.stringify(summary);
      next = run?.type === 'audit' ? null : 'strategist';
    } else if (msg.kind === 'strategist') {
      const audit = await auditForRun(env, msg.runId, ctx);
      const r = await runStrategist(ctx, audit.pages);
      ai = r.ai;
      detail = `map=${r.mapCount} calendar=${r.calendarCount}`;
      next = 'meta';
    } else if (msg.kind === 'meta') {
      if ((await modeFor(env, msg.clientId, 'meta')) === 'off') {
        detail = 'skipped: title and description changes are switched off for this client';
      } else {
        const audit = await auditForRun(env, msg.runId, ctx);
        const links = audit.pages.map((p) => ({ url: p.link, anchor: p.title }));
        const r = await runMetaAgent(ctx, audit.pages, audit.issues, links);
        ai = r.ai;
        detail = `drafted=${r.drafted} needsInfo=${r.needsInfo} skipped=${r.skippedExisting}`;
        const auto = await autoApplyRun(env, msg.clientId, msg.runId, 'meta');
        if (auto.applied || auto.failed || auto.held) detail += ` auto-applied=${auto.applied} failed=${auto.failed} held(protected)=${auto.held}`;
      }
      next = run?.type === 'full' ? 'onpage' : null;
    } else if (msg.kind === 'onpage') {
      if ((await modeFor(env, msg.clientId, 'onpage')) === 'off') {
        detail = 'skipped: on-page edits are switched off for this client';
      } else {
        const audit = await auditForRun(env, msg.runId, ctx);
        const r = await runOnPageAgent(ctx, audit.pages, { limit: 5 });
        ai = r.ai;
        detail = `drafted=${r.drafted} skipped=${r.skipped}`;
        const auto = await autoApplyRun(env, msg.clientId, msg.runId, 'onpage');
        if (auto.applied || auto.failed || auto.held) detail += ` auto-applied=${auto.applied} failed=${auto.failed} held(protected)=${auto.held}`;
      }
      next = run?.type === 'full' ? 'report' : null;
    } else if (msg.kind === 'content') {
      if ((await modeFor(env, msg.clientId, 'content')) === 'off') {
        detail = 'skipped: new posts are switched off for this client';
      } else {
        const topic = typeof msg.payload?.topic === 'string' ? msg.payload.topic : undefined;
        const n = topic ? 1 : (await getSettings(env, msg.clientId)).posts_per_run;
        const drafted: string[] = [];
        let reason = '';
        const sum = { tokensIn: 0, tokensOut: 0, costPaise: 0, model: '' };
        for (let i = 0; i < n; i++) {
          const r = await runContentAgent(ctx, { topic });
          if (r.ai.model) sum.model = r.ai.model;
          sum.tokensIn += r.ai.tokensIn ?? 0; sum.tokensOut += r.ai.tokensOut ?? 0; sum.costPaise += r.ai.costPaise ?? 0;
          if (!r.draftedTitle) { reason = r.reason ?? 'nothing to draft'; break; }
          drafted.push(r.draftedTitle);
        }
        detail = drafted.length ? `drafted: ${drafted.join(' | ')}` : `skipped: ${reason}`;
        ai = sum;
        const auto = await autoApplyRun(env, msg.clientId, msg.runId, 'content');
        if (auto.applied || auto.failed) detail += ` auto-published=${auto.applied} failed=${auto.failed}`;
      }
    } else if (msg.kind === 'report') {
      const r = await runReporter(ctx);
      ai = r.ai;
      detail = r.pdfKey ? `report ${r.pdfKey} · ${r.delta}` : r.delta;
      // After-report housekeeping; none of it may fail the run.
      const m = await measureImpacts(env, msg.clientId).catch(() => null);
      if (m?.measured) detail += ` · results measured for ${m.measured} change(s)`;
      await checkAlerts(env, msg.clientId, r.pulled).catch(() => undefined);
      if (run?.type === 'report') {
        const rd = await generateRoundup(env, msg.clientId).catch(() => null);
        if (rd) {
          detail += rd.emailed.length ? ` · roundup emailed to ${rd.emailed.length}` : ' · roundup saved';
          if (rd.email_error) detail += ' (email failed)';
        }
      }
    }
    await finishStep(env, stepId, 'done', { model: ai.model ?? null, tokensIn: ai.tokensIn ?? 0, tokensOut: ai.tokensOut ?? 0, costPaise: ai.costPaise ?? 0, detail });
  } catch (err) {
    await finishStep(env, stepId, 'failed', { detail: String(err).slice(0, 500) });
    await logAgent(env, msg.clientId, msg.runId, agentFor(msg.kind), `Step failed: ${msg.kind}`, null, String(err).slice(0, 300), 0, 'failed');
    throw err;
  }

  await syncRunCost(env, msg.runId);
  if (next) await enqueue(env, { ...msg, kind: next });
  else await finishRun(env, msg.runId);
  return next;
}

interface AuditArtifact { summary: Record<string, number>; issues: AuditIssue[]; pages: LitePage[] }

async function auditForRun(env: Env, runId: string, ctx: Awaited<ReturnType<typeof loadCtx>>): Promise<AuditArtifact> {
  const art = await many<{ content: string }>(
    env.DB,
    "SELECT content FROM artifacts WHERE run_id = ?1 AND type = 'audit' ORDER BY created_at DESC LIMIT 1",
    runId
  );
  if (art.length) return JSON.parse(art[0].content) as AuditArtifact;
  const fresh = await runAuditor(ctx);
  return { summary: fresh.summary, issues: fresh.issues, pages: fresh.pages };
}

async function syncRunCost(env: Env, runId: string): Promise<void> {
  await exec(
    env.DB,
    'UPDATE runs SET cost_paise = (SELECT COALESCE(SUM(cost_paise),0) FROM ai_spend WHERE run_id = ?1) WHERE id = ?1',
    runId
  );
}

async function finishRun(env: Env, runId: string): Promise<void> {
  await exec(env.DB, "UPDATE runs SET status = 'done', finished_at = ?2 WHERE id = ?1 AND status != 'failed'", runId, nowIso());
}

export async function pauseRun(env: Env, msg: JobMessage, reason: string): Promise<void> {
  await exec(env.DB, "UPDATE runs SET status = 'paused', error = ?2 WHERE id = ?1", msg.runId, reason);
  await logAgent(env, msg.clientId, msg.runId, agentFor(msg.kind), 'Run paused — needs your attention', null, reason, 0, 'paused');
  await raiseAlert(env, msg.clientId, 'run_failed', 'warning', `The last run paused: ${reason.slice(0, 200)}`).catch(() => undefined);
}

export async function markRunFailed(env: Env, msg: JobMessage, reason: string): Promise<void> {
  await exec(env.DB, "UPDATE runs SET status = 'failed', error = ?2, finished_at = ?3 WHERE id = ?1", msg.runId, reason, nowIso());
  await logAgent(env, msg.clientId, msg.runId, agentFor(msg.kind), 'Run failed', null, reason, 0, 'alert');
  await raiseAlert(env, msg.clientId, 'run_failed', 'warning', `The last run failed: ${reason.slice(0, 200)}`).catch(() => undefined);
}
