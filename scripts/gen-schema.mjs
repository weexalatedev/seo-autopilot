import fs from 'node:fs';

const sql = fs.readFileSync('migrations/0001_init.sql', 'utf8');
const ts = `// AUTO-GENERATED from migrations/0001_init.sql — do not edit by hand.
// A test asserts this file stays byte-identical to the migration. Regenerate:
//   node scripts/gen-schema.mjs

export const SCHEMA_SQL = ${JSON.stringify(sql)};

let schemaPromise: Promise<unknown> | null = null;

/** Ensure the schema exists (runs at most once per isolate).
 * Comments are stripped before splitting on ';' so comment punctuation can never
 * produce an incomplete statement. */
export function ensureSchema(db: D1Database): Promise<unknown> {
  if (!schemaPromise) {
    const clean = SCHEMA_SQL.split('\\n').filter((line) => !line.trim().startsWith('--')).join('\\n');
    const stmts = clean.split(';').map((s) => s.trim()).filter((s) => s.length > 0).map((sql) => db.prepare(sql));
    schemaPromise = db.batch(stmts);
  }
  return schemaPromise;
}
`;
fs.writeFileSync('src/schema.ts', ts);
console.log('src/schema.ts regenerated');
