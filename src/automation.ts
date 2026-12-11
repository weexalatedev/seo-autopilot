// Automation modes per client and per kind of change:
//   off     → the agent step is skipped
//   approve → drafts wait in the approval queue (default)
//   auto    → drafts are applied straight away and logged, with one-click undo;
//             pages on the protected list still wait for approval.

import type { Env } from './types';
import { many } from './db';
import { getSettings, type Mode } from './settings';
import { publishApproval } from './publish';

export type ChangeKind = 'meta' | 'content' | 'onpage';
const modeOf = (s: Awaited<ReturnType<typeof getSettings>>, kind: ChangeKind): Mode =>
  kind === 'meta' ? s.meta_mode : kind === 'onpage' ? s.onpage_mode : s.content_mode;

export async function modeFor(env: Env, clientId: string, kind: ChangeKind): Promise<Mode> {
  return modeOf(await getSettings(env, clientId), kind);
}

/** Applies this run's pending drafts when the client is in auto mode. Call while holding the site lock. */
export async function autoApplyRun(env: Env, clientId: string, runId: string, kind: ChangeKind): Promise<{ applied: number; failed: number; held: number }> {
  const s = await getSettings(env, clientId);
  const mode = modeOf(s, kind);
  const out = { applied: 0, failed: 0, held: 0 };
  if (mode !== 'auto') return out;
  const rows = await many<{ id: string; post_id: number | null }>(
    env.DB, "SELECT id, post_id FROM approvals WHERE client_id = ?1 AND run_id = ?2 AND kind = ?3 AND status = 'pending' ORDER BY created_at ASC",
    clientId, runId, kind
  );
  for (const r of rows) {
    if (kind !== 'content' && r.post_id && s.protected_post_ids.includes(r.post_id)) { out.held++; continue; }
    const res = await publishApproval(env, r.id, { by: 'auto-apply', lockHeld: true, auto: true });
    if (res.ok) out.applied++; else out.failed++;
  }
  return out;
}

/** Applies one approval straight away when its kind is in auto mode and the page isn't protected.
 * Used by skills and the playground; the caller must not hold the site lock. */
export async function autoApplyOne(env: Env, clientId: string, aprId: string, kind: ChangeKind, postId: number | null): Promise<'applied' | 'pending' | 'failed'> {
  const s = await getSettings(env, clientId);
  if (modeOf(s, kind) !== 'auto') return 'pending';
  if (kind !== 'content' && postId && s.protected_post_ids.includes(postId)) return 'pending';
  const r = await publishApproval(env, aprId, { by: 'auto-apply', auto: true });
  return r.ok ? 'applied' : 'failed';
}
