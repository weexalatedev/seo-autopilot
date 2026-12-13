// Admin API: clients, onboarding, voice cards, kill switch, dashboard aggregates.
// Every query is scoped by client_id — multi-tenancy is enforced here, no exceptions.

import { Hono } from 'hono';
import type { Env } from '../types';
import { ensureSchema } from '../schema';
import { exec, insert, many, nowIso, one } from '../db';
import { newId, istMonth } from '../ids';
import { saveVoiceVersion, voiceHistory } from '../voice-store';
import { encryptSecret } from '../crypto';
import { actorLabel, type AppEnv } from '../auth';
import { detectSeoPlugin, probeSite, type WpSite } from '../wp';
import { effectiveSeoPlugin, getSettings, saveSettings, validateSettings } from '../settings';
import { bootstrap } from '../seed';
import { normalizeVoiceCard } from '../voice';
import { monthlySpendPaise } from '../caps';
import { billingRequired } from '../billing';
import { normalizeGa4PropertyId } from '../ga4';
import { analyticsSummary, refreshAnalytics } from '../analytics';
import { normalizeWpUrl } from '../validate';

export const adminRoutes = new Hono<AppEnv>();



adminRoutes.post('/api/admin/bootstrap', async (c) => {
  await ensureSchema(c.env.DB);
  const body = await c.req.json<{ demo?: boolean }>().catch(() => ({ demo: false }));
  // Demo data only on an explicit request, and only when DEMO_MODE=1 (never in production).
  const result = await bootstrap(c.env, body.demo === true);
  return c.json({ ok: true, ...result });
});

adminRoutes.get('/api/dashboard', async (c) => {
  await ensureSchema(c.env.DB);
  const month = istMonth();
  const totals = await one<{ clients: number; mrr: number }>(
    c.env.DB, "SELECT COUNT(*) AS clients, COALESCE(SUM(monthly_fee),0) AS mrr FROM clients WHERE status = 'active'"
  );
  const spend = await one<{ s: number }>(
    c.env.DB, 'SELECT COALESCE(SUM(cost_paise),0) AS s FROM ai_spend WHERE substr(date,1,7) = ?1', month
  );
  const pending = await one<{ n: number }>(c.env.DB, "SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'");
  const failed = await one<{ n: number }>(
    c.env.DB, "SELECT COUNT(*) AS n FROM runs WHERE status = 'failed' AND created_at > datetime('now','-7 days')"
  );
  const alerts = await one<{ n: number }>(
    c.env.DB, "SELECT COUNT(*) AS n FROM agent_logs WHERE status IN ('alert','paused') AND created_at > datetime('now','-7 days')"
  );
  return c.json({
    clients: totals?.clients ?? 0,
    mrr_paise: totals?.mrr ?? 0,
    month_ai_spend_paise: spend?.s ?? 0,
    pending_approvals: pending?.n ?? 0,
    failed_runs_7d: failed?.n ?? 0,
    alerts_7d: alerts?.n ?? 0,
  });
});

adminRoutes.get('/api/clients', async (c) => {
  await ensureSchema(c.env.DB);
  const month = istMonth();
  const rows = await many<any>(
    c.env.DB,
    `SELECT c.id, c.name, c.slug, c.plan, c.status, c.monthly_fee, c.ai_cap_monthly, c.kill_switch,
            s.wp_url, s.health,
            (SELECT COUNT(*) FROM approvals a WHERE a.client_id = c.id AND a.status = 'pending') AS pending_approvals,
            (SELECT COALESCE(SUM(sp.cost_paise),0) FROM ai_spend sp WHERE sp.client_id = c.id AND substr(sp.date,1,7) = '${month}') AS month_spend,
            (SELECT g.clicks FROM gsc_snapshots g WHERE g.client_id = c.id ORDER BY g.period_end DESC LIMIT 1) AS gsc_clicks,
            (SELECT g.impressions FROM gsc_snapshots g WHERE g.client_id = c.id ORDER BY g.period_end DESC LIMIT 1) AS gsc_impressions
       FROM clients c LEFT JOIN sites s ON s.client_id = c.id
      ORDER BY c.created_at ASC`
  );
  return c.json({ clients: rows });
});

adminRoutes.post('/api/clients', async (c) => {
  await ensureSchema(c.env.DB);
  const b = await c.req.json<{
    name: string; plan?: string; wp_url: string; wp_username: string; wp_app_password: string;
    gsc_property_id?: string; ga4_property_id?: string; contact_name?: string; contact_email?: string;
    monthly_fee?: number; ai_cap_monthly?: number; ai_cap_daily?: number; skip_probe?: boolean;
  }>();
  if (!b?.name || !b?.wp_url || !b?.wp_username || !b?.wp_app_password) {
    return c.json({ error: 'name, wp_url, wp_username and wp_app_password are required' }, 400);
  }
  if (!c.env.ENCRYPTION_KEY) return c.json({ error: 'ENCRYPTION_KEY is not configured' }, 503);
  if (b.ga4_property_id && !normalizeGa4PropertyId(b.ga4_property_id)) {
    return c.json({ error: 'GA4 property id must be the numeric id, e.g. 123456789' }, 400);
  }
  const wpUrl = normalizeWpUrl(b.wp_url);
  if (!wpUrl) return c.json({ error: 'wp_url must be a full https address, e.g. https://example.com' }, 400);
  b.wp_url = wpUrl;
  const slug = b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (await one(c.env.DB, 'SELECT id FROM clients WHERE slug = ?1', slug)) {
    return c.json({ error: `slug '${slug}' already exists` }, 409);
  }
  const probe = b.skip_probe ? { ok: true, detail: 'probe skipped' } : await probeSite(c.env, { url: b.wp_url, username: b.wp_username, appPassword: b.wp_app_password });
  const clientId = newId('cli');
  await insert(c.env.DB, 'clients', {
    id: clientId, name: b.name, slug, plan: b.plan ?? 'growth', status: 'active',
    monthly_fee: b.monthly_fee ?? (billingRequired(c.env) ? 1499900 : 0), ai_cap_monthly: b.ai_cap_monthly ?? 180000,
    ai_cap_daily: b.ai_cap_daily ?? 12000, kill_switch: 0,
    contact_name: b.contact_name ?? null, contact_email: b.contact_email ?? null, created_at: nowIso(),
  });
  await insert(c.env.DB, 'sites', {
    id: newId('site'), client_id: clientId, wp_url: b.wp_url, wp_username: b.wp_username,
    wp_app_password_enc: await encryptSecret(b.wp_app_password, c.env.ENCRYPTION_KEY),
    gsc_property_id: b.gsc_property_id?.trim() || null, ga4_property_id: normalizeGa4PropertyId(b.ga4_property_id) ?? null,
    rank_math: 1, health: probe.ok ? 'ok' : 'error', last_wp_ok_at: probe.ok ? nowIso() : null,
    created_at: nowIso(),
  });
  // Voice Card is filled together with the client on a 30-minute call (§07) — start from the template.
  await insert(c.env.DB, 'voice_cards', {
    id: newId('vc'), client_id: clientId, version: 1, active: 1,
    content: JSON.stringify({
      business: b.name, services: [], cities: [], audience: '', not_audience: '',
      tone: 'direct, plain, no hype', banned_words: [], competitors_never_mention: [],
      claims_never_invent: ['prices', 'testimonials'], proof: [], good_examples: [], bad_examples: [],
      real_questions: [], global_prompt: '',
    }),
    created_by: 'agency', created_at: nowIso(),
  });
  const seo = probe.ok && !b.skip_probe
    ? await rememberSeoPlugin(c.env, clientId, { url: b.wp_url, username: b.wp_username, appPassword: b.wp_app_password })
    : null;
  return c.json({ ok: true, client_id: clientId, slug, probe, seo_plugin: seo }, 201);
});

adminRoutes.get('/api/clients/:id', async (c) => {
  await ensureSchema(c.env.DB);
  const id = c.req.param('id');
  const client = await one<any>(c.env.DB, 'SELECT * FROM clients WHERE id = ?1', id);
  if (!client) return c.json({ error: 'not found' }, 404);
  const site = await one<any>(
    c.env.DB,
    'SELECT id, wp_url, wp_username, gsc_property_id, ga4_property_id, rank_math, health, last_wp_ok_at, created_at, (wp_app_password_enc IS NOT NULL) AS has_app_password FROM sites WHERE client_id = ?1',
    id
  );
  const voice = await one<any>(
    c.env.DB,
    'SELECT id, version, content, created_at FROM voice_cards WHERE client_id = ?1 AND active = 1 ORDER BY version DESC LIMIT 1',
    id
  );
  const monthSpend = await monthlySpendPaise(c.env.DB, id);
  const counts = await one<any>(
    c.env.DB,
    `SELECT
       (SELECT COUNT(*) FROM approvals WHERE client_id = ?1 AND status = 'pending') AS pending,
       (SELECT COUNT(*) FROM runs WHERE client_id = ?1) AS runs,
       (SELECT COUNT(*) FROM agent_logs WHERE client_id = ?1) AS logs`,
    id
  );
  const baseline = await one<any>(
    c.env.DB, "SELECT * FROM gsc_snapshots WHERE client_id = ?1 AND kind = 'baseline' ORDER BY period_end DESC LIMIT 1", id
  );
  return c.json({ client, site, voice, month_spend_paise: monthSpend, counts, baseline });
});

adminRoutes.patch('/api/clients/:id', async (c) => {
  const id = c.req.param('id');
  const b = await c.req.json<Record<string, unknown>>();
  const allowed = ['plan', 'status', 'monthly_fee', 'ai_cap_monthly', 'ai_cap_daily', 'contact_name', 'contact_email'];
  const fields: string[] = [];
  const vals: unknown[] = [];
  for (const [k, v] of Object.entries(b ?? {})) {
    if (!allowed.includes(k) || v === undefined) continue;
    fields.push(`${k} = ?${fields.length + 2}`);
    vals.push(v);
  }
  if (!fields.length) return c.json({ error: 'nothing to update' }, 400);
  await exec(c.env.DB, `UPDATE clients SET ${fields.join(', ')} WHERE id = ?1`, id, ...vals);
  return c.json({ ok: true });
});

adminRoutes.post('/api/clients/:id/kill-switch', async (c) => {
  const id = c.req.param('id');
  const b = await c.req.json<{ on: boolean }>();
  await exec(c.env.DB, 'UPDATE clients SET kill_switch = ?2 WHERE id = ?1', id, b.on ? 1 : 0);
  if (b.on) {
    await exec(
      c.env.DB,
      "UPDATE runs SET status = 'paused', error = 'kill switch engaged' WHERE client_id = ?1 AND status IN ('queued','running')",
      id
    );
    await insert(c.env.DB, 'agent_logs', {
      id: newId('log'), client_id: id, run_id: null, agent: 'you',
      action: 'Kill switch engaged — all queued and future runs stopped',
      before_val: null, after_val: 'kill_switch=ON', cost_paise: 0, status: 'alert', created_at: nowIso(),
    });
  }
  return c.json({ ok: true, kill_switch: b.on });
});

adminRoutes.post('/api/clients/:id/probe-wp', async (c) => {
  const id = c.req.param('id');
  const site = await one<any>(c.env.DB, 'SELECT * FROM sites WHERE client_id = ?1', id);
  if (!site) return c.json({ error: 'no site connected' }, 404);
  if (!c.env.ENCRYPTION_KEY) return c.json({ error: 'ENCRYPTION_KEY is not configured' }, 503);
  const { decryptSecret } = await import('../crypto');
  const appPassword = await decryptSecret(site.wp_app_password_enc, c.env.ENCRYPTION_KEY);
  const probe = await probeSite(c.env, { url: site.wp_url, username: site.wp_username, appPassword });
  await exec(c.env.DB, 'UPDATE sites SET health = ?2, last_wp_ok_at = ?3 WHERE id = ?1', site.id, probe.ok ? 'ok' : 'error', probe.ok ? nowIso() : site.last_wp_ok_at);
  const seo = probe.ok ? await rememberSeoPlugin(c.env, id, { url: site.wp_url, username: site.wp_username, appPassword }) : null;
  return c.json({ ...probe, seo_plugin: seo });
});

adminRoutes.get('/api/clients/:id/voice', async (c) => {
  const id = c.req.param('id');
  const cards = await many<any>(
    c.env.DB,
    'SELECT id, version, active, content, created_by, created_at FROM voice_cards WHERE client_id = ?1 ORDER BY version DESC',
    id
  );
  const history = await voiceHistory(c.env.DB, id, false);
  const settings = await getSettings(c.env, id).catch(() => null);
  return c.json({ versions: cards, history, client_locked: !!settings?.client_voice_locked });
});

adminRoutes.put('/api/clients/:id/voice', async (c) => {
  const id = c.req.param('id');
  const b = await c.req.json<{ content: unknown }>().catch(() => ({ content: null }));
  const norm = normalizeVoiceCard(b?.content);
  if (!norm.ok) return c.json({ error: norm.error }, 400);
  if (!(await one(c.env.DB, 'SELECT id FROM clients WHERE id = ?1', id))) return c.json({ error: 'not found' }, 404);
  const a = c.get('actor');
  // Versioned: old runs keep the version they used, future runs use this one (§02).
  const r = await saveVoiceVersion(c.env.DB, id, norm.card, {
    label: a ? actorLabel(a) : 'agency', role: a?.kind === 'master' ? 'master' : (a?.role ?? 'agency_admin'), email: a?.email ?? 'agency',
  });
  return c.json({ ok: true, version: r.version, changed: r.fields });
});

adminRoutes.get('/api/clients/:id/snapshots', async (c) => {
  const id = c.req.param('id');
  const rows = await many<any>(
    c.env.DB,
    'SELECT kind, period_start, period_end, clicks, impressions, ctr, avg_position, indexed_pages, created_at FROM gsc_snapshots WHERE client_id = ?1 ORDER BY period_end DESC LIMIT 60',
    id
  );
  return c.json({ snapshots: rows });
});

/** Edit the connected site: WordPress address, login, app password (stored encrypted) and Google ids.
 * Changing the WordPress address, user or password re-checks the connection. */
adminRoutes.patch('/api/clients/:id/site', async (c) => {
  const id = c.req.param('id');
  const site = await one<any>(c.env.DB, 'SELECT * FROM sites WHERE client_id = ?1', id);
  if (!site) return c.json({ error: 'no site connected' }, 404);
  const b = await c.req.json<{
    wp_url?: string; wp_username?: string; wp_app_password?: string;
    gsc_property_id?: string | null; ga4_property_id?: string | null;
  }>().catch(() => null);
  if (!b) return c.json({ error: 'JSON body required' }, 400);

  const next = { wp_url: site.wp_url as string, wp_username: site.wp_username as string, enc: site.wp_app_password_enc as string | null };
  let wpChanged = false;
  if (typeof b.wp_url === 'string' && b.wp_url.trim() && b.wp_url.trim() !== site.wp_url) {
    const u = normalizeWpUrl(b.wp_url);
    if (!u) return c.json({ error: 'wp_url must be a full https address, e.g. https://example.com' }, 400);
    next.wp_url = u;
    wpChanged = true;
  }
  if (typeof b.wp_username === 'string' && b.wp_username.trim() && b.wp_username.trim() !== site.wp_username) {
    next.wp_username = b.wp_username.trim();
    wpChanged = true;
  }
  let plainPassword: string | null = null;
  if (typeof b.wp_app_password === 'string' && b.wp_app_password.trim()) {
    if (!c.env.ENCRYPTION_KEY) return c.json({ error: 'ENCRYPTION_KEY is not configured' }, 503);
    plainPassword = b.wp_app_password.trim();
    next.enc = await encryptSecret(plainPassword, c.env.ENCRYPTION_KEY);
    wpChanged = true;
  }
  let gsc = site.gsc_property_id as string | null;
  if (b.gsc_property_id !== undefined) gsc = (b.gsc_property_id ?? '').trim() || null;
  let ga4 = site.ga4_property_id as string | null;
  if (b.ga4_property_id !== undefined) {
    const raw = (b.ga4_property_id ?? '').trim();
    if (raw && !normalizeGa4PropertyId(raw)) return c.json({ error: 'GA4 property id must be the numeric id, e.g. 123456789' }, 400);
    ga4 = raw ? normalizeGa4PropertyId(raw) : null;
  }

  let probe: { ok: boolean; detail: string } | null = null;
  if (wpChanged) {
    if (!plainPassword) {
      if (!c.env.ENCRYPTION_KEY || !next.enc) return c.json({ error: 'send wp_app_password too when changing the site address or user' }, 400);
      const { decryptSecret } = await import('../crypto');
      plainPassword = await decryptSecret(next.enc, c.env.ENCRYPTION_KEY);
    }
    probe = await probeSite(c.env, { url: next.wp_url, username: next.wp_username, appPassword: plainPassword });
    if (probe.ok) probe = { ...probe, detail: `${probe.detail} · ${await rememberSeoPlugin(c.env, id, { url: next.wp_url, username: next.wp_username, appPassword: plainPassword })}` };
  }
  await exec(
    c.env.DB,
    `UPDATE sites SET wp_url = ?2, wp_username = ?3, wp_app_password_enc = ?4, gsc_property_id = ?5, ga4_property_id = ?6,
            health = ?7, last_wp_ok_at = ?8 WHERE id = ?1`,
    site.id, next.wp_url, next.wp_username, next.enc, gsc, ga4,
    probe ? (probe.ok ? 'ok' : 'error') : site.health,
    probe?.ok ? nowIso() : site.last_wp_ok_at
  );
  await insert(c.env.DB, 'agent_logs', {
    id: newId('log'), client_id: id, run_id: null, agent: 'you',
    action: 'Site connection settings updated', before_val: null,
    after_val: [wpChanged ? 'WordPress login' : null, b.gsc_property_id !== undefined ? 'Search Console' : null, b.ga4_property_id !== undefined ? 'GA4' : null].filter(Boolean).join(', ') || 'no change',
    cost_paise: 0, status: 'done', created_at: nowIso(),
  });
  return c.json({ ok: true, probe });
});

/** Pull fresh Search Console + GA4 numbers now (the Friday report does this automatically). */
adminRoutes.post('/api/clients/:id/analytics/refresh', async (c) => {
  const id = c.req.param('id');
  if (!(await one(c.env.DB, 'SELECT id FROM clients WHERE id = ?1', id))) return c.json({ error: 'not found' }, 404);
  return c.json({ ok: true, ...(await refreshAnalytics(c.env, id)) });
});

adminRoutes.get('/api/clients/:id/analytics', async (c) => {
  return c.json(await analyticsSummary(c.env, c.req.param('id')));
});

/** After a good connection check, remember which SEO plugin the site runs (used when the setting is "auto"). */
async function rememberSeoPlugin(env: AppEnv['Bindings'], clientId: string, site: WpSite): Promise<string> {
  const d = await detectSeoPlugin(env, site).catch((e) => ({ plugin: null, detail: String(e).slice(0, 200) }));
  if (d.plugin) {
    const cur = await getSettings(env, clientId);
    if (cur.seo_plugin_detected !== d.plugin) await saveSettings(env, clientId, { seo_plugin_detected: d.plugin });
  }
  return d.detail;
}

/** Automation settings for one client (modes, protected pages, SEO plugin, schedule, alerts, goals, roundups). */
adminRoutes.get('/api/clients/:id/settings', async (c) => {
  const id = c.req.param('id');
  if (!(await one(c.env.DB, 'SELECT id FROM clients WHERE id = ?1', id))) return c.json({ error: 'not found' }, 404);
  const s = await getSettings(c.env, id);
  return c.json({ settings: s, seo_plugin_in_use: effectiveSeoPlugin(s) });
});

adminRoutes.put('/api/clients/:id/settings', async (c) => {
  const id = c.req.param('id');
  if (!(await one(c.env.DB, 'SELECT id FROM clients WHERE id = ?1', id))) return c.json({ error: 'not found' }, 404);
  const b = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!b || typeof b !== 'object') return c.json({ error: 'JSON body required' }, 400);
  delete b.seo_plugin_detected; // only the connection check sets this
  const v = validateSettings(b);
  if ('error' in v) return c.json({ error: v.error }, 400);
  const before = await getSettings(c.env, id);
  const after = await saveSettings(c.env, id, v.values);
  const changed = Object.keys(v.values).filter((k) => JSON.stringify((before as any)[k]) !== JSON.stringify((after as any)[k]));
  if (changed.length) {
    await insert(c.env.DB, 'agent_logs', {
      id: newId('log'), client_id: id, run_id: null, agent: 'you', action: 'Automation settings changed',
      before_val: changed.map((k) => `${k}: ${JSON.stringify((before as any)[k])}`).join('; ').slice(0, 500),
      after_val: changed.map((k) => `${k}: ${JSON.stringify((after as any)[k])}`).join('; ').slice(0, 500),
      cost_paise: 0, status: 'done', created_at: nowIso(),
    });
  }
  return c.json({ ok: true, settings: after, seo_plugin_in_use: effectiveSeoPlugin(after) });
});
