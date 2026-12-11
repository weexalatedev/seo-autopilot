// Durable Object: one instance per client site = one run at a time per client.
// This is the concurrency lock — not a database flag we hope works.
// Locks are strictly exclusive (no re-entrancy) and holder-scoped on release.

import type { Env } from './types';

export class RunBusyError extends Error {}

interface LockState { holder: string; expiresAt: number }

export class SiteLock {
  locks = new Map<string, LockState>();

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const body = await request.json<{ key: string; holder?: string; ttlMs?: number }>().catch(() => null);
    if (!body?.key) return new Response(JSON.stringify({ ok: false, error: 'missing key' }), { status: 400 });
    const holder = body.holder ?? 'unknown';

    if (url.pathname === '/acquire') {
      const cur = this.locks.get(body.key);
      if (cur && cur.expiresAt > Date.now()) {
        return new Response(JSON.stringify({ ok: false, busyUntil: cur.expiresAt, holder: cur.holder }));
      }
      this.locks.set(body.key, { holder, expiresAt: Date.now() + (body.ttlMs ?? 120_000) });
      return new Response(JSON.stringify({ ok: true }));
    }
    if (url.pathname === '/release') {
      const cur = this.locks.get(body.key);
      // Only the exact holder may release; expired locks may be cleared by anyone.
      if (!cur || cur.holder === holder || cur.expiresAt <= Date.now()) {
        this.locks.delete(body.key);
      }
      return new Response(JSON.stringify({ ok: true }));
    }
    return new Response(JSON.stringify({ ok: false, error: 'unknown route' }), { status: 404 });
  }
}

/** Run `fn` while holding the per-site lock. Throws RunBusyError when busy. */
export async function withSiteLock(env: Env, siteId: string, holder: string, fn: () => Promise<unknown>): Promise<void> {

  const id = env.SITE_LOCK.idFromName(siteId);
  const stub = env.SITE_LOCK.get(id);
  const acquire = await stub.fetch(new Request('https://site-lock/acquire', {
    method: 'POST',
    body: JSON.stringify({ key: siteId, holder, ttlMs: 120_000 }),
  }));
  const res = await acquire.json<{ ok: boolean; busyUntil?: number }>();
  if (!res.ok) throw new RunBusyError(`another run is active until ${new Date(res.busyUntil ?? 0).toISOString()}`);
  try {
    await fn();
  } finally {
    await stub
      .fetch(new Request('https://site-lock/release', { method: 'POST', body: JSON.stringify({ key: siteId, holder }) }))
      .catch(() => undefined);
  }
}

