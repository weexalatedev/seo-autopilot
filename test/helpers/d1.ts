// Minimal D1 stand-in on Node's built-in SQLite, for integration tests.
// Covers what the app uses: prepare().bind().first/all/run, batch, exec.
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_SQL } from '../../src/schema';

type Val = string | number | bigint | null | Uint8Array;
const norm = (v: unknown): Val => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as Val));

class Stmt {
  constructor(private db: DatabaseSync, private sql: string, private args: Val[] = []) {}
  bind(...a: unknown[]) { return new Stmt(this.db, this.sql, a.map(norm)); }
  async first<T>(col?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.args) as Record<string, unknown> | undefined;
    if (!row) return null;
    return (col ? row[col] : { ...row }) as T;
  }
  async all<T>() {
    const rows = this.db.prepare(this.sql).all(...this.args).map((r) => ({ ...(r as object) }));
    return { results: rows as T[], success: true, meta: {} };
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.args);
    return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) }, results: [] };
  }
  runSync() { return this.db.prepare(this.sql).run(...this.args); }
}

export function makeD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA_SQL);
  const d1 = {
    prepare: (sql: string) => new Stmt(db, sql),
    async batch(stmts: Stmt[]) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        db.exec('COMMIT');
        return out;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    async exec(sql: string) { db.exec(sql); return { count: 0, duration: 0 }; },
  };
  return d1 as unknown as D1Database;
}

/** SiteLock stub: same acquire/release contract as the Durable Object. */
export function makeLockNs(): DurableObjectNamespace {
  const locks = new Map<string, string>();
  const stub = {
    async fetch(req: Request) {
      const path = new URL(req.url).pathname;
      const b = (await req.json()) as { key: string; holder?: string };
      if (path === '/acquire') {
        if (locks.has(b.key)) return new Response(JSON.stringify({ ok: false }));
        locks.set(b.key, b.holder ?? 'x');
        return new Response(JSON.stringify({ ok: true }));
      }
      locks.delete(b.key);
      return new Response(JSON.stringify({ ok: true }));
    },
  };
  return { idFromName: (n: string) => n, get: () => stub } as unknown as DurableObjectNamespace;
}
