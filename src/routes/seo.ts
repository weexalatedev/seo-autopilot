// SEO health, analytics detail, Skills and the Playground, for the agency app and the client portal.
// The agency reaches any client by id; a client login only ever reaches its own client.

import { Hono, type Context } from 'hono';
import { actorLabel, isAgencyRole, isClientRole, type AppEnv } from '../auth';
import { many, one } from '../db';
import { seoOverview, seoPage } from '../seo-data';
import { analyticsDetail, parseRange } from '../analytics-detail';
import { playground, runSkill, skillHistory, skillUsage, SKILLS, SKILL_BY_ID, canRun, type SkillId, type SkillInput } from '../skills';

export const seoRoutes = new Hono<AppEnv>();

async function agencyClient(c: Context<AppEnv>): Promise<string | null> {
  const id = c.req.param('id');
  if (!id) return null;
  return (await one<{ id: string }>(c.env.DB, 'SELECT id FROM clients WHERE id = ?1', id))?.id ?? null;
}

function portalClient(c: Context<AppEnv>): string | null {
  const a = c.get('actor');
  if (isClientRole(a.role)) return a.clientId;
  if (isAgencyRole(a.role)) return c.req.query('client_id') || null;
  return null;
}

type Resolver = (c: Context<AppEnv>) => Promise<string | null> | string | null;

function readSkillInput(b: any): SkillInput {
  const input: SkillInput = {};
  if (Number.isInteger(b?.page_id)) input.page_id = b.page_id;
  if (typeof b?.url === 'string') input.url = b.url.slice(0, 500);
  if (typeof b?.topic === 'string') input.topic = b.topic.slice(0, 200);
  if (b?.apply && typeof b.apply === 'object' && typeof b.apply.title === 'string' && typeof b.apply.description === 'string') {
    input.apply = { title: b.apply.title.slice(0, 200), description: b.apply.description.slice(0, 400), focus_keyword: typeof b.apply.focus_keyword === 'string' ? b.apply.focus_keyword.slice(0, 100) : undefined };
  }
  return input;
}

function mount(prefix: string, resolve: Resolver) {
  const notFound = (c: Context<AppEnv>) => c.json({ error: prefix.includes('portal') ? 'client_id is required' : 'not found' }, prefix.includes('portal') ? 400 : 404);

  seoRoutes.get(`${prefix}/seo`, async (c) => {
    const id = await resolve(c); if (!id) return notFound(c);
    return c.json(await seoOverview(c.env, id));
  });

  seoRoutes.get(`${prefix}/seo/pages/:pid`, async (c) => {
    const id = await resolve(c); if (!id) return notFound(c);
    const p = await seoPage(c.env, id, Number(c.req.param('pid')));
    return p ? c.json(p) : c.json({ error: 'page not found in any audit' }, 404);
  });

  seoRoutes.get(`${prefix}/analytics/detail`, async (c) => {
    const id = await resolve(c); if (!id) return notFound(c);
    const fresh = c.req.query('fresh') === '1' && !isClientRole(c.get('actor').role);
    return c.json(await analyticsDetail(c.env, id, parseRange(c.req.query('days')), { fresh }));
  });

  seoRoutes.get(`${prefix}/skills`, async (c) => {
    const id = await resolve(c); if (!id) return notFound(c);
    const a = c.get('actor');
    const pages = await one<{ content: string }>(c.env.DB, "SELECT content FROM artifacts WHERE client_id = ?1 AND type = 'audit' ORDER BY created_at DESC LIMIT 1", id);
    let list: { id: number; title: string; url: string; wp_type: string; builder: string | null }[] = [];
    try {
      list = ((pages ? JSON.parse(pages.content).pages : []) ?? []).map((p: any) => ({ id: p.id, title: p.title, url: p.link, wp_type: p.wp_type, builder: p.stats?.builder ?? null }));
    } catch { /* no pages */ }
    return c.json({
      skills: SKILLS.map((s) => ({ ...s, allowed: canRun(a, s).ok })),
      pages: list,
      usage: await skillUsage(c.env, id),
      history: await skillHistory(c.env, id),
    });
  });

  seoRoutes.post(`${prefix}/skills/:skill`, async (c) => {
    const id = await resolve(c); if (!id) return notFound(c);
    const skill = c.req.param('skill') as SkillId;
    if (!SKILL_BY_ID.has(skill)) return c.json({ error: 'unknown skill' }, 404);
    const b = await c.req.json().catch(() => ({}));
    const a = c.get('actor');
    const r = await runSkill(c.env, id, skill, readSkillInput(b), { actor: a, label: actorLabel(a) });
    if (r.status === 'refused' && !canRun(a, SKILL_BY_ID.get(skill)!).ok) return c.json({ ...r, error: r.summary }, 403);
    return c.json(r);
  });

  seoRoutes.post(`${prefix}/playground`, async (c) => {
    const id = await resolve(c); if (!id) return notFound(c);
    const b = await c.req.json<{ text?: string }>().catch(() => ({} as { text?: string }));
    if (typeof b.text !== 'string' || !b.text.trim()) return c.json({ error: 'type what you want done' }, 400);
    const a = c.get('actor');
    return c.json(await playground(c.env, id, b.text, { actor: a, label: actorLabel(a) }));
  });
}

mount('/api/clients/:id', agencyClient);
mount('/api/portal', portalClient);

/** Agency-wide: each client's latest SEO score, for the SEO tools overview. */
seoRoutes.get('/api/seo/clients', async (c) => {
  const rows = await many<{ id: string; name: string; wp_url: string | null; score: number | null; prev: number | null; at: string | null }>(c.env.DB, `
    SELECT cl.id, cl.name, s.wp_url,
      (SELECT score FROM seo_scores x WHERE x.client_id = cl.id AND x.scope = 'site' ORDER BY created_at DESC LIMIT 1) AS score,
      (SELECT score FROM seo_scores x WHERE x.client_id = cl.id AND x.scope = 'site' ORDER BY created_at DESC LIMIT 1 OFFSET 1) AS prev,
      (SELECT created_at FROM seo_scores x WHERE x.client_id = cl.id AND x.scope = 'site' ORDER BY created_at DESC LIMIT 1) AS at
    FROM clients cl LEFT JOIN sites s ON s.client_id = cl.id
    WHERE cl.status != 'cancelled' ORDER BY cl.name`);
  return c.json({ clients: rows });
});
