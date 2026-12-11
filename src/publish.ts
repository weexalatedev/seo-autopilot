// Publishing and undo for approvals. Used by the agency approve button, the client
// portal (when the agency allows client approvals) and auto-apply mode.
// Every WordPress write runs under the site lock and is verified afterwards.

import type { ApprovalRow, Env } from './types';
import { exec, insert, many, nowIso, one } from './db';
import { newId } from './ids';
import { withSiteLock } from './do';
import { decryptSecret } from './crypto';
import { effectiveSeoPlugin, getSettings } from './settings';
import { applyMeta, getPageRaw, isDemo, publishPost, setPostStatus, writePage, type WpSite } from './wp';
import { applyOnPageOps, describeOps, hashText, type OnPageOps } from './onpage';

export type PublishResult = { ok: true; status: 'published' | 'reverted' | 'rejected' } | { ok: false; status: number; error: string };

async function loadWp(env: Env, siteId: string): Promise<WpSite> {
  const site = await one<{ client_id: string; wp_url: string; wp_username: string; wp_app_password_enc: string }>(
    env.DB, 'SELECT client_id, wp_url, wp_username, wp_app_password_enc FROM sites WHERE id = ?1', siteId
  );
  if (!site) throw new Error('site missing');
  if (!env.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY is not configured');
  return {
    url: site.wp_url, username: site.wp_username,
    appPassword: await decryptSecret(site.wp_app_password_enc, env.ENCRYPTION_KEY),
    seo: effectiveSeoPlugin(await getSettings(env, site.client_id)),
  };
}

/** WordPress type and public link of the page an approval targets, from the latest audit. */
export async function pageInfo(env: Env, apr: Pick<ApprovalRow, 'run_id' | 'client_id' | 'post_id'>): Promise<{ wpType: 'page' | 'post'; link: string | null }> {
  const audit = await many<{ content: string }>(
    env.DB,
    apr.run_id
      ? "SELECT content FROM artifacts WHERE run_id = ?1 AND type = 'audit' ORDER BY created_at DESC LIMIT 1"
      : "SELECT content FROM artifacts WHERE client_id = ?1 AND type = 'audit' ORDER BY created_at DESC LIMIT 1",
    apr.run_id ?? apr.client_id
  );
  const pages = audit.length ? ((JSON.parse(audit[0].content).pages ?? []) as { id: number; wp_type?: string; link?: string }[]) : [];
  const page = pages.find((p) => p.id === apr.post_id);
  return { wpType: page?.wp_type === 'post' ? 'post' : 'page', link: page?.link ?? null };
}

async function runLocked(env: Env, siteId: string, holder: string, lockHeld: boolean, fn: () => Promise<void>): Promise<void> {
  if (lockHeld) await fn();
  else await withSiteLock(env, siteId, holder, fn);
}

/** Approve (optionally with edits) and publish one pending approval. */
export async function publishApproval(
  env: Env,
  aprId: string,
  opts: { edits?: Record<string, unknown>; by: string; lockHeld?: boolean; auto?: boolean }
): Promise<PublishResult> {
  const apr = await one<ApprovalRow>(env.DB, 'SELECT * FROM approvals WHERE id = ?1', aprId);
  if (!apr) return { ok: false, status: 404, error: 'not found' };
  if (apr.status !== 'pending') return { ok: false, status: 409, error: `approval is ${apr.status}, not pending` };

  const after = JSON.parse(apr.after_json) as Record<string, unknown>;
  if (opts.edits && typeof opts.edits === 'object') {
    for (const k of ['title', 'description', 'focus_keyword']) {
      if (k in opts.edits) after[k] = typeof opts.edits[k] === 'string' ? (opts.edits[k] as string).trim() : opts.edits[k];
    }
  }
  if (apr.kind === 'meta') {
    // Never write a blank title or description to a live page.
    for (const k of ['title', 'description']) {
      if (typeof after[k] !== 'string' || !(after[k] as string).trim()) return { ok: false, status: 400, error: `${k} can't be empty` };
    }
  }

  try {
    const wp = await loadWp(env, apr.site_id);
    await runLocked(env, apr.site_id, `approve:${apr.id}`, !!opts.lockHeld, async () => {
      if (apr.kind === 'onpage') {
        if (!apr.post_id) throw new Error('page id missing');
        const wpType = after.wp_type === 'post' ? 'post' : 'page';
        const ops = (after.ops ?? {}) as OnPageOps;
        const cur = await getPageRaw(env, wp, apr.post_id, wpType);
        if (cur.raw.length > 400_000) throw new Error('this page is too large to edit safely here; make the change in WordPress');
        const res = after.body_editable === false ? null : applyOnPageOps(cur.raw, ops);
        const newTitle = typeof ops.title === 'string' && ops.title.trim() && ops.title !== cur.title ? ops.title : undefined;
        if (!newTitle && !res?.changed) throw new Error('nothing left to change on this page (it may have been fixed already)');
        const w = await writePage(env, wp, apr.post_id, wpType, { title: newTitle, content: res?.changed ? res.content : undefined });
        if (!w.verified) throw new Error('WP verification failed after the on-page edit — check the page in WordPress (Revisions) before retrying');
        // Keep what undo needs: the exact body and title before, and a fingerprint of the body after.
        apr.before_json = JSON.stringify({ title: cur.title, raw: res?.changed ? cur.raw : null, raw_after_hash: res?.changed ? hashText(res.content) : null });
        after.applied = [...(newTitle ? [`Page title changed to "${newTitle}"`] : []), ...(res?.applied ?? [])];
        if (cur.link) after.link = cur.link;
      } else if (apr.kind === 'meta') {
        if (!apr.post_id) throw new Error('page id missing');
        const info = await pageInfo(env, apr);
        const result = await applyMeta(env, wp, apr.post_id, info.wpType, {
          title: String(after.title ?? ''),
          description: String(after.description ?? ''),
          focus_keyword: after.focus_keyword ? String(after.focus_keyword) : undefined,
        });
        if (!result.verified) throw new Error('WP verification failed after meta write — check the site manually before retrying');
        after.wp_type = info.wpType;
        if (info.link) after.link = info.link;
      } else {
        if (!apr.post_id) throw new Error('draft post id missing');
        await publishPost(env, wp, apr.post_id);
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await exec(env.DB, `UPDATE approvals SET status = 'failed', reject_reason = ?2 WHERE id = ?1`, aprId, msg.slice(0, 300));
    await insert(env.DB, 'agent_logs', {
      id: newId('log'), client_id: apr.client_id, run_id: apr.run_id, agent: opts.auto ? 'publisher' : 'you',
      action: `Publish failed for "${apr.post_title}"`,
      before_val: null, after_val: msg.slice(0, 300), cost_paise: 0, status: 'failed', created_at: nowIso(),
    });
    return { ok: false, status: 500, error: msg };
  }

  const now = nowIso();
  await exec(
    env.DB,
    `UPDATE approvals SET status = 'published', after_json = ?2, edits_json = ?3, approved_by = ?4, approved_at = ?5, published_at = ?5, before_json = ?6 WHERE id = ?1`,
    aprId, JSON.stringify(after), opts.edits ? JSON.stringify(opts.edits) : null, opts.by, now, apr.before_json
  );
  const before = apr.before_json ? JSON.parse(apr.before_json) : null;
  if (apr.kind === 'onpage') {
    await insert(env.DB, 'agent_logs', {
      id: newId('log'), client_id: apr.client_id, run_id: apr.run_id, agent: opts.auto ? 'publisher' : 'you',
      action: opts.auto ? `Auto-applied on-page fixes for "${apr.post_title}"` : `Approved on-page fixes for "${apr.post_title}"`,
      before_val: before?.title ? String(before.title) : null,
      after_val: ((after.applied as string[] | undefined) ?? describeOps((after.ops ?? {}) as OnPageOps)).join(' · ').slice(0, 1000),
      cost_paise: 0, status: opts.auto ? 'done' : 'approved', created_at: now,
    });
    return { ok: true, status: 'published' };
  }
  await insert(env.DB, 'agent_logs', {
    id: newId('log'), client_id: apr.client_id, run_id: apr.run_id, agent: opts.auto ? 'publisher' : 'you',
    action: opts.auto ? `Auto-applied ${apr.kind} change for "${apr.post_title}"` : `Approved ${apr.kind} change for "${apr.post_title}"`,
    before_val: before ? String(before.title ?? '(none)') : '(new draft)',
    after_val: String(after.title ?? 'published'),
    cost_paise: 0, status: opts.auto ? 'done' : 'approved', created_at: now,
  });
  return { ok: true, status: 'published' };
}

/** Undo a published change: restore the old title/description, or move a published post back to draft. */
export async function revertApproval(env: Env, aprId: string, opts: { by: string }): Promise<PublishResult> {
  const apr = await one<ApprovalRow>(env.DB, 'SELECT * FROM approvals WHERE id = ?1', aprId);
  if (!apr) return { ok: false, status: 404, error: 'not found' };
  if (apr.status !== 'published') return { ok: false, status: 409, error: `only published changes can be undone (this one is ${apr.status})` };
  const before = (apr.before_json ? JSON.parse(apr.before_json) : {}) as Record<string, unknown>;
  const after = JSON.parse(apr.after_json) as Record<string, unknown>;
  try {
    const wp = await loadWp(env, apr.site_id);
    await withSiteLock(env, apr.site_id, `revert:${apr.id}`, async () => {
      if (apr.kind === 'onpage') {
        if (!apr.post_id) throw new Error('page id missing');
        const wpType = after.wp_type === 'post' ? 'post' : 'page';
        const cur = await getPageRaw(env, wp, apr.post_id, wpType);
        const patch: { title?: string; content?: string } = {};
        if (typeof before.raw === 'string') {
          // Demo fixtures never change, so there is nothing to compare against there.
          if (before.raw_after_hash && !isDemo(env, wp.url) && hashText(cur.raw) !== before.raw_after_hash) {
            throw new Error('this page was edited after the change, so undoing it here could lose those edits. Use Revisions in WordPress instead');
          }
          patch.content = before.raw;
        }
        if (typeof before.title === 'string' && before.title !== cur.title) patch.title = before.title;
        const w = await writePage(env, wp, apr.post_id, wpType, patch);
        if (!w.verified) throw new Error('WP verification failed after undo — check the page manually');
      } else if (apr.kind === 'meta') {
        if (!apr.post_id) throw new Error('page id missing');
        const wpType = after.wp_type === 'post' ? 'post' : (await pageInfo(env, apr)).wpType;
        const result = await applyMeta(env, wp, apr.post_id, wpType, {
          title: String(before.title ?? ''),
          description: String(before.description ?? ''),
          focus_keyword: before.focus_keyword ? String(before.focus_keyword) : undefined,
        });
        if (!result.verified) throw new Error('WP verification failed after undo — check the page manually');
      } else {
        if (!apr.post_id) throw new Error('post id missing');
        await setPostStatus(env, wp, apr.post_id, 'draft');
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await insert(env.DB, 'agent_logs', {
      id: newId('log'), client_id: apr.client_id, run_id: apr.run_id, agent: 'you',
      action: `Undo failed for "${apr.post_title}"`, before_val: null, after_val: msg.slice(0, 300),
      cost_paise: 0, status: 'failed', created_at: nowIso(),
    });
    return { ok: false, status: 500, error: msg };
  }
  await exec(env.DB, `UPDATE approvals SET status = 'reverted', reject_reason = ?2 WHERE id = ?1`, aprId, `undone by ${opts.by} at ${nowIso()}`);
  await insert(env.DB, 'agent_logs', {
    id: newId('log'), client_id: apr.client_id, run_id: apr.run_id, agent: 'you',
    action: apr.kind === 'meta' ? `Undid title/description change for "${apr.post_title}"` : apr.kind === 'onpage' ? `Undid on-page fixes for "${apr.post_title}"` : `Moved "${apr.post_title}" back to draft`,
    before_val: String(after.title ?? ''), after_val: apr.kind === 'content' ? 'draft' : String(before.title ?? '(none)'),
    cost_paise: 0, status: 'done', created_at: nowIso(),
  });
  return { ok: true, status: 'reverted' };
}

/** Reject a pending approval. */
export async function rejectApproval(env: Env, aprId: string, opts: { reason?: string; by: string }): Promise<PublishResult> {
  const apr = await one<ApprovalRow>(env.DB, 'SELECT * FROM approvals WHERE id = ?1', aprId);
  if (!apr) return { ok: false, status: 404, error: 'not found' };
  if (apr.status !== 'pending') return { ok: false, status: 409, error: `approval is ${apr.status}, not pending` };
  const reason = (opts.reason ?? '').trim().slice(0, 300) || `rejected by ${opts.by}`;
  await exec(env.DB, `UPDATE approvals SET status = 'rejected', reject_reason = ?2, approved_by = ?3, approved_at = ?4 WHERE id = ?1`, aprId, reason, opts.by, nowIso());
  await insert(env.DB, 'agent_logs', {
    id: newId('log'), client_id: apr.client_id, run_id: apr.run_id, agent: 'you',
    action: `Rejected ${apr.kind} draft for "${apr.post_title}"`,
    before_val: null, after_val: reason, cost_paise: 0, status: 'rejected', created_at: nowIso(),
  });
  return { ok: true, status: 'rejected' };
}
