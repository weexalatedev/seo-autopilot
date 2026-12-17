import fs from 'node:fs';

// Every migration, in file-name order, joined with a newline. All statements are
// idempotent (CREATE ... IF NOT EXISTS), so ensureSchema can apply the whole set on any database.
const files = fs.readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort();
const sql = files.map((f) => fs.readFileSync(`migrations/${f}`, 'utf8')).join('\n');
const ts = `// AUTO-GENERATED from migrations/*.sql (${files.join(', ')}) — do not edit by hand.
// A test asserts this file stays byte-identical to the migrations. Regenerate:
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
    schemaPromise = db.batch(stmts).catch((err) => { schemaPromise = null; throw err; });
  }
  return schemaPromise;
}
`;
fs.writeFileSync('src/schema.ts', ts);
console.log('src/schema.ts regenerated');
