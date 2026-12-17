// Saving brand voice versions with a record of who changed which fields.
import { exec, insert, many, nowIso, one } from './db';
import { newId } from './ids';
import type { VoiceCardContent } from './types';
import { AGENCY_FIELDS, voiceChanges } from './voice';

export async function activeVoice(db: D1Database, clientId: string): Promise<{ version: number; card: VoiceCardContent; created_at: string } | null> {
  const row = await one<{ version: number; content: string; created_at: string }>(
    db, 'SELECT version, content, created_at FROM voice_cards WHERE client_id = ?1 AND active = 1 ORDER BY version DESC LIMIT 1', clientId);
  if (!row) return null;
  try { return { version: row.version, card: JSON.parse(row.content), created_at: row.created_at }; } catch { return null; }
}

/** Store a new active version and log the change. Returns the changed field names (empty = nothing saved). */
export async function saveVoiceVersion(
  db: D1Database, clientId: string, card: VoiceCardContent, by: { label: string; role: string; email: string }
): Promise<{ version: number; fields: string[] }> {
  const cur = await activeVoice(db, clientId);
  const fields = voiceChanges(cur?.card ?? null, card);
  if (cur && !fields.length) return { version: cur.version, fields };
  const max = await one<{ version: number }>(db, 'SELECT MAX(version) AS version FROM voice_cards WHERE client_id = ?1', clientId);
  const version = (max?.version ?? 0) + 1;
  await exec(db, 'UPDATE voice_cards SET active = 0 WHERE client_id = ?1', clientId);
  const at = nowIso();
  await insert(db, 'voice_cards', {
    id: newId('vc'), client_id: clientId, version, active: 1, content: JSON.stringify(card), created_by: by.email, created_at: at,
  });
  await insert(db, 'voice_edits', {
    id: newId('ve'), client_id: clientId, version, by_label: by.label, by_role: by.role, fields_json: JSON.stringify(fields), created_at: at,
  });
  return { version, fields };
}

export interface VoiceEdit { version: number; by: string; role: string; fields: string[]; at: string }

/** Edit history. For clients, agency-only fields are left out, and edits that touched only them are dropped. */
export async function voiceHistory(db: D1Database, clientId: string, forClient: boolean, limit = 30): Promise<VoiceEdit[]> {
  const rows = await many<{ version: number; by_label: string; by_role: string; fields_json: string; created_at: string }>(
    db, 'SELECT version, by_label, by_role, fields_json, created_at FROM voice_edits WHERE client_id = ?1 ORDER BY created_at DESC, version DESC LIMIT ?2', clientId, limit);
  const hidden = new Set<string>(AGENCY_FIELDS);
  const out: VoiceEdit[] = [];
  for (const r of rows) {
    let fields: string[] = [];
    try { fields = JSON.parse(r.fields_json); } catch { /* keep empty */ }
    if (forClient) {
      fields = fields.filter((f) => !hidden.has(f));
      if (!fields.length) continue;
    }
    const agency = r.by_role.startsWith('agency') || r.by_role === 'master';
    out.push({ version: r.version, by: forClient && agency ? 'Your agency' : r.by_label, role: r.by_role, fields, at: r.created_at });
  }
  return out;
}
