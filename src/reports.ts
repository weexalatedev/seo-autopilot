// Serving a stored report PDF. The R2 key lives in the report artifact's JSON (pdf_key)
// and must sit under that client's own reports/<slug>/ folder.

import type { Env } from './types';
import { one } from './db';

export async function reportPdfResponse(env: Env, row: { client_id: string; type: string; content: string } | null): Promise<Response> {
  const notFound = () => new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
  if (!row || row.type !== 'report') return notFound();
  let key: unknown = null;
  try { key = JSON.parse(row.content)?.pdf_key; } catch { /* old report without a key */ }
  const client = await one<{ slug: string }>(env.DB, 'SELECT slug FROM clients WHERE id = ?1', row.client_id);
  if (typeof key !== 'string' || !client || !key.startsWith(`reports/${client.slug}/`) || key.includes('..')) return notFound();
  const obj = await env.REPORTS.get(key);
  if (!obj) return notFound();
  const name = key.split('/').pop() ?? 'report.pdf';
  return new Response(obj.body, {
    headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'private, no-store' },
  });
}
