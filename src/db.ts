import { SCHEMA_SQL, ensureSchema } from './schema';

export { SCHEMA_SQL, ensureSchema };

/** Small helpers so route/agent code stays readable over raw D1. */
export async function one<T>(db: D1Database, sql: string, ...binds: unknown[]): Promise<T | null> {
  const r = await db.prepare(sql).bind(...binds).first<T>();
  return r ?? null;
}

export async function many<T>(db: D1Database, sql: string, ...binds: unknown[]): Promise<T[]> {
  const r = await db.prepare(sql).bind(...binds).all<T>();
  return r.results ?? [];
}

export async function exec(db: D1Database, sql: string, ...binds: unknown[]): Promise<void> {
  await db.prepare(sql).bind(...binds).run();
}

export async function insert(db: D1Database, table: string, row: Record<string, unknown>): Promise<void> {
  const keys = Object.keys(row);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => `?${i + 1}`).join(',')})`;
  await db.prepare(sql).bind(...keys.map((k) => row[k])).run();
}

export function nowIso(): string {
  return new Date().toISOString();
}
