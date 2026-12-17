// WeExalate SEO Pilot — Worker entry.
// One Worker serves: the admin API (/api/*), the agent queue consumer,
// cron triggers, and the admin UI (inlined from ./public via src/ui-assets.ts).

import { Hono } from 'hono';
import type { Env, JobMessage } from './types';
import { adminRoutes } from './routes/admin';
import { workRoutes } from './routes/work';
import { authRoutes } from './routes/auth';
import { userRoutes } from './routes/users';
import { portalRoutes } from './routes/portal';
import { seoRoutes } from './routes/seo';
import { automationRoutes } from './routes/automation';
import { accessRequestRoutes, publicRoutes } from './routes/public';
import { authGate } from './routes/mw';
import type { AppEnv } from './auth';
import { queueBatch } from './queue';
import { cronScheduled } from './cron';
import { ensureSchema } from './schema';
import { UI } from './ui-assets';

export { SiteLock } from './do';

export const app = new Hono<AppEnv>();

// Every /api/* request passes the auth gate (public: health, login, webhooks).
app.use('/api/*', authGate);

app.get('/api/health', async (c) => {
  await ensureSchema(c.env.DB);
  return c.json({ ok: true, app: 'weexalate-seo-pilot', time: new Date().toISOString() });
});

app.route('/', authRoutes);  // login, logout, me, password
app.route('/', userRoutes);  // team + client logins (agency admin)
app.route('/', portalRoutes); // client portal (own client only)
app.route('/', seoRoutes);   // SEO health, analytics detail, skills, playground
app.route('/', adminRoutes); // clients, sites, voice, snapshots
app.route('/', automationRoutes); // change log, alerts, roundups, goals
app.route('/', workRoutes);  // runs/approvals/log + Razorpay webhook
app.route('/', publicRoutes); // landing page forms (public)
app.route('/', accessRequestRoutes); // access requests (agency)

// Public landing page at /, the app (agency + client portal) at /app.
// Both are generated into src/ui-assets.ts from ./public.
const PAGE_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY' };
app.get('/', (c) => c.html(UI['landing.html'].body, 200, PAGE_HEADERS));
app.get('/app', (c) => c.html(UI['index.html'].body, 200, PAGE_HEADERS));
app.get('/app/', (c) => c.redirect('/app', 301));
app.get('/login', (c) => c.redirect('/app', 302));
app.get('/landing.css', (c) => c.body(UI['landing.css'].body, 200, { 'content-type': 'text/css; charset=utf-8' }));
app.get('/robots.txt', (c) => c.text('User-agent: *\nAllow: /$\nDisallow: /app\nDisallow: /api/\n'));
app.get('/tools.js', (c) => c.body(UI['tools.js'].body, 200, { 'content-type': 'text/javascript; charset=utf-8' }));
app.get('/app.js', (c) => c.body(UI['app.js'].body, 200, { 'content-type': 'text/javascript; charset=utf-8' }));
app.get('/styles.css', (c) => c.body(UI['styles.css'].body, 200, { 'content-type': 'text/css; charset=utf-8' }));
app.get('/blueprint.html', (c) => c.html(UI['blueprint.html'].body));

app.notFound((c) => {
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'not found' }, 404);
  return c.redirect('/', 302);
});

export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => app.fetch(req, env, ctx),
  queue: (batch: MessageBatch<unknown>, env: Env) => queueBatch(batch as unknown as MessageBatch<JobMessage>, env),
  scheduled: cronScheduled,
} satisfies ExportedHandler<Env>;

