// First-run bootstrap + demo seed (mirrors the blueprint's illustrative pilot).

import { encryptSecret } from './crypto';
import { exec, insert, one } from './db';
import { newId, istDate } from './ids';
import type { Env, VoiceCardContent } from './types';

export const DEMO_SLUG = 'weexalate-pilot';

export function demoVoiceCard(): VoiceCardContent {
  return {
    business: 'Sharma Power Systems — silent genset sales, service and repair in Vapi',
    services: ['Silent genset sales', 'Genset service and AMC', 'Generator repair', 'DG set installation'],
    cities: ['Vapi', 'Valsad', 'Daman'],
    audience: 'Factories, housing societies, hospitals and shops in south Gujarat that need reliable backup power',
    not_audience: 'Residential portable-generator buyers outside south Gujarat',
    tone: 'direct, plain, no hype',
    banned_words: ['best-in-class', 'revolutionary', 'cheap', 'world-class'],
    competitors_never_mention: [],
    claims_never_invent: ['prices', 'discounts', 'response-time guarantees', 'testimonials'],
    proof: ['Serving since 1998', 'Authorised dealer with trained technicians', 'AMC clients across Vapi GIDC'],
    good_examples: ['We service what we sell — one team, one number to call.'],
    bad_examples: ['Unleash the power of seamless synergy!'],
    real_questions: ['How often should a genset be serviced?', 'What kVA rating do I need for a small factory?'],
  };
}

/** Demo data is only ever allowed when DEMO_MODE=1 (local dev and tests). Production never seeds it. */
export function demoAllowed(env: Env): boolean {
  return env.DEMO_MODE === '1';
}

/** Create schema (idempotent) and, only in demo mode and only when asked, seed the demo pilot client. */
export async function bootstrap(env: Env, withDemo: boolean): Promise<{ seeded: boolean; clientId?: string; demo_disabled?: boolean }> {
  if (!withDemo) return { seeded: false };
  if (!demoAllowed(env)) return { seeded: false, demo_disabled: true };
  const existing = await one<{ id: string }>(env.DB, 'SELECT id FROM clients WHERE slug = ?1', DEMO_SLUG);
  if (existing) return { seeded: false, clientId: existing.id };
  if (!env.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY must be set before seeding (a dev key is fine for local)');

  const clientId = newId('cli');
  const siteId = newId('site');
  await insert(env.DB, 'clients', {
    id: clientId, name: 'WeExalate Pilot (demo)', slug: DEMO_SLUG, plan: 'growth', status: 'active',
    monthly_fee: 1499900, ai_cap_monthly: 180000, ai_cap_daily: 12000, kill_switch: 0,
    contact_name: 'Pilot Contact', contact_email: 'pilot@weexalate.com', created_at: new Date().toISOString(),
  });
  await insert(env.DB, 'sites', {
    id: siteId, client_id: clientId, wp_url: 'https://demo.wp.local', wp_username: 'weexalate-seo',
    wp_app_password_enc: await encryptSecret('demo-app-password', env.ENCRYPTION_KEY),
    gsc_property_id: null, ga4_property_id: null, rank_math: 1, health: 'ok',
    last_wp_ok_at: new Date().toISOString(), created_at: new Date().toISOString(),
  });
  await insert(env.DB, 'voice_cards', {
    id: newId('vc'), client_id: clientId, version: 1, active: 1,
    content: JSON.stringify(demoVoiceCard()), created_by: 'agency', created_at: new Date().toISOString(),
  });
  const end = istDate();
  const start = new Date(Date.now() - 27 * 86400_000).toISOString().slice(0, 10);
  await insert(env.DB, 'gsc_snapshots', {
    id: newId('gsc'), client_id: clientId, site_id: siteId, kind: 'baseline',
    period_start: start, period_end: end,
    clicks: 118, impressions: 9412, ctr: 0.0125, avg_position: 24.6, indexed_pages: 48,
    created_at: new Date().toISOString(),
  });
  // Sample log rows mirroring the blueprint's example format (illustrative only)
  const samples: [string, string, string | null, string, string, number][] = [
    ['auditor', 'Scanned 10 pages', null, 'missing_meta_description: 6, missing_focus_keyword: 8', 'done', 0],
    ['meta', 'Fixed /services page title', '"Services"', '"Silent Genset Service in Vapi | Sharma Power"', 'awaiting_approval', 8],
    ['you', 'Approved 9 of 10 drafts', null, '1 rejected: wrong city name', 'approved', 0],
    ['reporter', 'Weekly GSC pull', null, 'Impressions +18% vs prior 28d', 'done', 21],
  ];

  for (const [agent, action, before, after, status, cost] of samples) {
    await insert(env.DB, 'agent_logs', {
      id: newId('log'), client_id: clientId, run_id: null, agent, action,
      before_val: before, after_val: after, cost_paise: cost, status, created_at: new Date().toISOString(),
    });
  }
  await exec(env.DB, "UPDATE sites SET health = 'ok' WHERE id = ?1", siteId);
  return { seeded: true, clientId };
}
