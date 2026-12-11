// Change results: for each title/description change that has been live for 28 days,
// compare the page's Search Console numbers for the 28 days before and after it went live.

import type { Env } from './types';
import { many, one } from './db';
import { fetchGscPage } from './gsc';

const DAY = 86400_000;
const WINDOW = 28;
const d = (t: number) => new Date(t).toISOString().slice(0, 10);

export async function measureImpacts(env: Env, clientId: string, limit = 10): Promise<{ measured: number; skipped: number }> {
  const site = await one<{ gsc_property_id: string | null }>(env.DB, 'SELECT gsc_property_id FROM sites WHERE client_id = ?1', clientId);
  const out = { measured: 0, skipped: 0 };
  if (!site?.gsc_property_id) return out;
  // GSC data lags ~3 days, so the "after" window needs WINDOW + 3 days of history.
  const cutoff = new Date(Date.now() - (WINDOW + 3) * DAY).toISOString();
  const rows = await many<{ id: string; after_json: string; published_at: string }>(
    env.DB,
    `SELECT a.id, a.after_json, a.published_at FROM approvals a
       LEFT JOIN change_impacts i ON i.approval_id = a.id
      WHERE a.client_id = ?1 AND a.kind = 'meta' AND a.status = 'published'
        AND a.published_at IS NOT NULL AND a.published_at <= ?2 AND i.approval_id IS NULL
      ORDER BY a.published_at ASC LIMIT ?3`,
    clientId, cutoff, limit
  );
  for (const r of rows) {
    const link = (JSON.parse(r.after_json) as { link?: string }).link;
    if (!link) { out.skipped++; continue; }
    const live = new Date(r.published_at).getTime();
    const before = await fetchGscPage(env, site.gsc_property_id, link, d(live - WINDOW * DAY), d(live - DAY));
    const after = await fetchGscPage(env, site.gsc_property_id, link, d(live + DAY), d(live + WINDOW * DAY));
    if (!before || !after) { out.skipped++; continue; }
    await env.DB.prepare(
      `INSERT INTO change_impacts (approval_id, client_id, page_url, window_days, clicks_before, clicks_after,
         impressions_before, impressions_after, position_before, position_after, measured_at)
       VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11) ON CONFLICT(approval_id) DO NOTHING`
    ).bind(r.id, clientId, link, WINDOW, before.clicks, after.clicks, before.impressions, after.impressions,
      Math.round(before.avg_position * 10) / 10, Math.round(after.avg_position * 10) / 10, new Date().toISOString()).run();
    out.measured++;
  }
  return out;
}

/** The change log: everything applied, undone or rejected, newest first, with results where measured. */
export async function listChanges(env: Env, clientId: string, limit = 100) {
  const rows = await many<any>(
    env.DB,
    `SELECT a.id, a.kind, a.post_id, a.post_title, a.before_json, a.after_json, a.status, a.approved_by,
            a.published_at, a.created_at,
            i.window_days, i.clicks_before, i.clicks_after, i.impressions_before, i.impressions_after,
            i.position_before, i.position_after, i.measured_at
       FROM approvals a LEFT JOIN change_impacts i ON i.approval_id = a.id
      WHERE a.client_id = ?1 AND a.status IN ('published','reverted','rejected','failed')
      ORDER BY COALESCE(a.published_at, a.created_at) DESC LIMIT ?2`,
    clientId, limit
  );
  return rows.map((r) => ({
    id: r.id, kind: r.kind, post_id: r.post_id, post_title: r.post_title, status: r.status,
    applied_by: r.approved_by, published_at: r.published_at, created_at: r.created_at,
    before: r.before_json ? JSON.parse(r.before_json) : null,
    after: JSON.parse(r.after_json),
    can_undo: r.status === 'published',
    impact: r.measured_at ? {
      window_days: r.window_days,
      clicks: { before: r.clicks_before, after: r.clicks_after },
      impressions: { before: r.impressions_before, after: r.impressions_after },
      position: { before: r.position_before, after: r.position_after },
    } : null,
  }));
}
