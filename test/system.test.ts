import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA_SQL } from '../src/schema';
import { buildPdf } from '../src/pdf';
import { SiteLock, RunBusyError } from '../src/do';
import { withSiteLock } from '../src/do';

describe('schema sync', () => {
  it('src/schema.ts matches migrations/*.sql (in file-name order) byte-for-byte', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    expect(files[0]).toBe('0001_init.sql');
    expect(SCHEMA_SQL).toBe(files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n'));
  });

  it('migrations only use idempotent CREATE ... IF NOT EXISTS statements', () => {
    const clean = SCHEMA_SQL.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    for (const stmt of clean.split(';').map((s) => s.trim()).filter(Boolean)) {
      expect(stmt).toMatch(/^CREATE (UNIQUE )?(TABLE|INDEX) IF NOT EXISTS/);
    }
  });
});

describe('pdf generator', () => {
  it('produces a valid minimal PDF', () => {
    const bytes = buildPdf('WeExalate SEO Pilot — report', [
      { text: 'THIS WEEK, IN PLAIN LANGUAGE', bold: true },
      { text: 'Impressions +18% vs prior 28d' },
      { text: 'Price ₹12,999 becomes Rs.12,999 (ascii only)' },
    ]);
    const s = Buffer.from(bytes).toString('latin1');
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('/Type /Catalog');
    expect(s).toContain('xref');
    expect(s).toContain('Rs.12,999');
  });

  it('paginates long reports', () => {
    const lines = Array.from({ length: 120 }, (_, i) => ({ text: `line ${i}` }));
    const s = Buffer.from(buildPdf('multi', lines)).toString('latin1');
    const count = Number(s.match(/\/Count (\d+)/)?.[1] ?? 0);
    expect(count).toBeGreaterThan(1);
  });
});

describe('durable object site lock (one run at a time per client)', () => {
  const makeReq = (path: string, body: unknown) =>
    new Request(`https://lock${path}`, { method: 'POST', body: JSON.stringify(body) });

  it('acquire → busy for others → release → acquire again', async () => {
    const lock = new SiteLock();
    expect(((await (await lock.fetch(makeReq('/acquire', { key: 'site1', holder: 'run' }))).json()) as any).ok).toBe(true);
    const second = await (await lock.fetch(makeReq('/acquire', { key: 'site1', holder: 'run' }))).json() as any;
    expect(second.ok).toBe(false);
    await lock.fetch(makeReq('/release', { key: 'site1', holder: 'run' }));
    const third = await (await lock.fetch(makeReq('/acquire', { key: 'site1', holder: 'run' }))).json() as any;
    expect(third.ok).toBe(true);
  });

  it('withSiteLock wraps work and releases on failure', async () => {
    const calls: string[] = [];
    const fakeEnv = {
      SITE_LOCK: {
        idFromName: (n: string) => n,
        get: () => ({
          fetch: async (req: Request) => {
            calls.push(new URL(req.url).pathname);
            const body = await req.json() as any;
            return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
          },
        }),
      },
    } as any;
    let ran = false;
    await withSiteLock(fakeEnv, 'site1', 'run:test:audit', async () => { ran = true; });
    expect(ran).toBe(true);
    expect(calls).toEqual(['/acquire', '/release']);

    await expect(withSiteLock(fakeEnv, 'site1', 'run:test:audit', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(calls).toEqual(['/acquire', '/release', '/acquire', '/release']);
  });

  it('RunBusyError is a distinct error type the pipeline retries', () => {
    const e = new RunBusyError('busy');
    expect(e).toBeInstanceOf(RunBusyError);
    expect(e.message).toBe('busy');
  });
});
