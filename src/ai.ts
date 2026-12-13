// AI provider layer (blueprint §03):
//  - Haiku does the volume, Sonnet does the thinking
//  - Fallback order: Anthropic → Cline (when both keys are set) → fail + alert;
//    Cline only → Cline, retried once
//  - Every call: cap pre-check, strict-JSON validation, spend row in D1
//  - No keys configured (or AI_MOCK=1) → deterministic mock provider

import { checkCaps, CapExceededError, KillSwitchError } from './caps';
import { insert, nowIso } from './db';
import { istDate } from './ids';
import { usdCentsToPaise, MODEL_PRICES_USD_CENTS_PER_MTOK } from './money';
import { extractJson } from './validate';
import { mockMeta, mockReport, mockStrategy, mockOutline, mockContentFill, mockOnPage, mockSkill } from './ai-mock';
import type { Env } from './types';

export type AiTask = 'meta' | 'strategy' | 'outline' | 'content_fill' | 'report' | 'onpage' | 'skill' | 'router';

const TASK_MODEL: Record<AiTask, string> = {
  meta: 'claude-haiku-5-5',
  strategy: 'claude-sonnet-5-5',
  outline: 'claude-sonnet-5-5',
  content_fill: 'claude-haiku-5-5',
  report: 'claude-haiku-5-5',
  onpage: 'claude-haiku-5-5',
  skill: 'claude-haiku-5-5',
  router: 'claude-haiku-5-5',
};

/** Rough upper-bound cost per call, for the cap pre-check (paise). */
const ESTIMATE_PAISE: Record<string, number> = {
  'claude-haiku-5-5': 30,
  'claude-sonnet-5-5': 1000,
  'deepseek/deepseek-chat': 60,
  mock: 0,
};

export interface AiCallResult {
  json: Record<string, unknown>;
  provider: 'anthropic' | 'cline' | 'mock';
  model: string;
  tokensIn: number;
  tokensOut: number;
  costPaise: number;
}

export class AiError extends Error {}

const JSON_RULES = '\n\nReturn STRICT JSON only. No markdown, no prose, no code fences.';

async function callAnthropic(env: Env, model: string, system: string, user: string, maxTokens: number): Promise<{ text: string; tokensIn: number; tokensOut: number }> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY ?? '', 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    // Current Claude models think adaptively and reject a custom temperature. Effort keeps the
    // thinking short for these structured tasks; the extra max_tokens leaves room for it.
    body: JSON.stringify({
      model,
      max_tokens: maxTokens + 4000,
      output_config: { effort: model.includes('haiku') ? 'low' : 'medium' },
      system,
      messages: [{ role: 'user', content: user }],
    }),
  });
  if (!res.ok) throw new AiError(`anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = await res.json<any>();
  if (body.stop_reason === 'refusal') throw new AiError('anthropic declined the request');
  if (body.stop_reason === 'max_tokens') throw new AiError('anthropic reply was cut off (max_tokens)');
  const text = (body.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text ?? '').join('');
  if (!text) throw new AiError('anthropic returned empty content');
  return { text, tokensIn: body.usage?.input_tokens ?? 0, tokensOut: body.usage?.output_tokens ?? 0 };
}

async function callCline(env: Env, model: string, system: string, user: string, maxTokens: number): Promise<{ text: string; tokensIn: number; tokensOut: number }> {
  // Cline's OpenAI-compatible API lives under /api/v1 (docs.cline.bot/api/overview).
  const base = env.CLINE_BASE_URL?.trim() || 'https://api.cline.bot/api/v1';
  const res = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    // X-Response-Format asks for a plain OpenAI-style reply, which ClinePass models (cline-pass/...) need.
    headers: { authorization: `Bearer ${env.CLINE_API_KEY ?? ''}`, 'content-type': 'application/json', 'x-response-format': 'openai' },
    body: JSON.stringify({
      model,
      // ClinePass models may think before answering; extra room stops an empty reply.
      max_tokens: model.startsWith('cline-pass/') ? maxTokens + 4000 : maxTokens,
      temperature: 0.2,
      stream: false,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!res.ok) throw new AiError(`cline ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = await res.json<any>();
  const text = body.choices?.[0]?.message?.content ?? '';
  if (!text) throw new AiError('cline returned empty content');
  return { text, tokensIn: body.usage?.prompt_tokens ?? 0, tokensOut: body.usage?.completion_tokens ?? 0 };
}

function mockCall(task: AiTask, data: unknown): Record<string, unknown> {
  const d = (data ?? {}) as any;
  switch (task) {
    case 'meta': return mockMeta(d);
    case 'strategy': return mockStrategy(d);
    case 'outline': return mockOutline(d);
    case 'content_fill': return mockContentFill(d);
    case 'report': return mockReport(d);
    case 'onpage': return mockOnPage(d);
    case 'skill': return mockSkill(d);
    case 'router': return { skill: null };
  }
}

/** One governed AI call. Throws KillSwitchError / CapExceededError before spending. */
export async function runAi(
  env: Env,
  clientId: string,
  runId: string | null,
  task: AiTask,
  opts: { system: string; user: string; data?: unknown; maxTokens?: number }
): Promise<AiCallResult> {
  const model = TASK_MODEL[task];
  const maxTokens = opts.maxTokens ?? 1500;
  const capRow = await env.DB
    .prepare('SELECT kill_switch, ai_cap_monthly, ai_cap_daily FROM clients WHERE id = ?1')
    .bind(clientId).first<{ kill_switch: number; ai_cap_monthly: number; ai_cap_daily: number }>();
  if (!capRow) throw new AiError(`client ${clientId} not found`);
  const cap = await checkCaps(env.DB, capRow, clientId, ESTIMATE_PAISE[model] ?? 500);
  if (!cap.ok) {
    if (cap.reason === 'kill_switch') throw new KillSwitchError();
    throw new CapExceededError(cap.reason as 'daily' | 'monthly', cap.spentPaise, cap.capPaise);
  }

  const useMock = env.AI_MOCK === '1' || (!env.ANTHROPIC_API_KEY && !env.CLINE_API_KEY);
  const usdInr = Number(env.USD_INR ?? 88);
  // Cline model ids are provider-prefixed, e.g. deepseek/deepseek-chat or anthropic/claude-sonnet-4-6.
  // A CLINE_MODEL without the provider prefix (e.g. "deepseek-chat") is refused by Cline with a 400,
  // so fall back to the default rather than fail every AI step.
  const clineModel = clineModelFrom(env.CLINE_MODEL);

  let attempt = 0;
  let lastErr: unknown = null;
  const errors: string[] = [];
  while (attempt < 2) {
    try {
      let out: { text: string; tokensIn: number; tokensOut: number };
      let provider: AiCallResult['provider'];
      let billedModel: string;
      if (useMock) {
        provider = 'mock'; billedModel = 'mock';
        out = { text: JSON.stringify(mockCall(task, opts.data)), tokensIn: 0, tokensOut: 0 };
      } else if (env.ANTHROPIC_API_KEY && (attempt === 0 || !env.CLINE_API_KEY)) {
        provider = 'anthropic'; billedModel = model;
        const prompt = attempt === 0 ? opts.user : opts.user + JSON_RULES + '\nYour previous reply was not valid JSON. Return ONLY the JSON object.';
        out = await callAnthropic(env, model, opts.system, prompt, maxTokens);
      } else {
        // Second Cline try on a ClinePass model uses another ClinePass model, so one model's bad reply doesn't fail the step.
        const m = attempt > 0 && clineModel.startsWith('cline-pass/') && !env.ANTHROPIC_API_KEY ? CLINE_PASS_FALLBACK : clineModel;
        provider = 'cline'; billedModel = m;
        out = await callCline(env, m, opts.system, opts.user + JSON_RULES, maxTokens);
      }
      const json = extractJson(out.text);
      const p = MODEL_PRICES_USD_CENTS_PER_MTOK[billedModel] ?? MODEL_PRICES_USD_CENTS_PER_MTOK['deepseek/deepseek-chat'];
      const costUsdCents = provider === 'mock' || billedModel.startsWith('cline-pass/') ? 0
        : Math.round((out.tokensIn * p.in + out.tokensOut * p.out) / 1_000_000);
      const costPaise = usdCentsToPaise(costUsdCents, usdInr);
      await insert(env.DB, 'ai_spend', {
        id: crypto.randomUUID(), client_id: clientId, run_id: runId, date: istDate(),
        provider, model: billedModel, task,
        tokens_in: out.tokensIn, tokens_out: out.tokensOut, cost_paise: costPaise, created_at: nowIso(),
      });
      return { json, provider, model: billedModel, tokensIn: out.tokensIn, tokensOut: out.tokensOut, costPaise };
    } catch (err) {
      errors.push(String(err).slice(0, 300));
      lastErr = err;
      attempt++;
    }
  }
  void lastErr;
  throw new AiError(`all providers failed for task ${task}: ${errors.join(' | ').slice(0, 700)}`);
}

// ClinePass model: covered by the account's ClinePass subscription, no per-token charge.
// Used whenever CLINE_MODEL is unset or not in provider/model form.
export const DEFAULT_CLINE_MODEL = 'cline-pass/deepseek-v4.1-flash';
/** Second-try ClinePass model when the first ClinePass call fails. */
export const CLINE_PASS_FALLBACK = 'cline-pass/qwen3.7-plus';
/** Cline wants "provider/model". Anything else falls back to the default. */
export function clineModelFrom(raw: string | undefined): string {
  const m = raw?.trim();
  return m && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:\/-]+$/.test(m) ? m : DEFAULT_CLINE_MODEL;
}
