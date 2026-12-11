import fs from 'node:fs';
import path from 'node:path';

// Inlines the admin UI (public/) into a TS module the Worker can serve directly.
// The cf/wrangler delegate in cf 0.15.0 cannot configure a static-assets
// directory for non-framework projects yet, so the Worker serves the UI itself.

const root = path.dirname(new URL(import.meta.url).pathname);
const files = [
  ['index.html', 'text/html; charset=utf-8'],
  ['landing.html', 'text/html; charset=utf-8'],
  ['landing.css', 'text/css; charset=utf-8'],
  ['tools.js', 'text/javascript; charset=utf-8'],
  ['app.js', 'text/javascript; charset=utf-8'],
  ['styles.css', 'text/css; charset=utf-8'],
  ['blueprint.html', 'text/html; charset=utf-8'],
];

let out = `// AUTO-GENERATED from ./public by scripts/gen-ui.mjs — do not edit by hand.
// Regenerate with: node scripts/gen-ui.mjs  (run automatically by \`npm run dev\` and \`npm run build\`)

export const UI: Record<string, { type: string; body: string }> = {
`;
for (const [name, type] of files) {
  const p = path.join(root, '..', 'public', name);
  if (!fs.existsSync(p)) throw new Error(`missing public/${name} — run from the project root`);
  const body = fs.readFileSync(p, 'utf8');
  out += `  ${JSON.stringify(name)}: { type: ${JSON.stringify(type)}, body: ${JSON.stringify(body)} },\n`;
}
out += '};\n';

fs.writeFileSync(path.join(root, '..', 'src', 'ui-assets.ts'), out);
console.log(`src/ui-assets.ts generated (${files.length} files, ${out.length} bytes)`);
