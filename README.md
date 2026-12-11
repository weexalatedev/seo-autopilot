# WeExalate SEO Pilot

Done-for-you SEO, run by agents, one WordPress site per client.
Built on Cloudflare: Workers + Hono · D1 · Queues · Durable Objects · R2 · Cron.

## What it does

| Area | What you get | Where |
|---|---|---|
| Agents | Auditor, Strategist, Meta (titles + descriptions), Content (blog drafts), Reporter | `src/agents/` |
| Weekly rhythm (IST) | Mon 9:00 audit and fixes · Wed 9:00 post draft · Fri 17:00 report, results, alerts, roundup. Each can be switched off per client | `src/cron.ts` |
| Automation per client | Titles/descriptions and new posts each set to **Off**, **Approve first** (default) or **Auto-apply**. Protected pages always wait for approval | `src/automation.ts`, `src/settings.ts` |
| Change log + undo | Every applied change with before → after, who applied it, one-click undo | `src/impacts.ts`, `POST /api/approvals/:id/revert` |
| Change results | 28 days after a title change goes live, the page's Search Console clicks, impressions and position before vs after | `src/impacts.ts` |
| Alerts | Click drop (your %), WordPress connection broken, Search Console / GA4 unreadable, run failed or paused, approvals waiting too long. One alert per problem; clears itself when fixed | `src/alerts.ts` |
| Weekly roundup | What changed, what waits, traffic, goals. Saved every Friday; emailed only when email is set up | `src/roundup.ts` |
| Monthly goals | Clicks, visits and leads targets with progress bars, shown to the client | `src/roundup.ts` |
| Analytics | Search Console + GA4 (sessions, users, organic sessions, key events) via one service account | `src/gsc.ts`, `src/ga4.ts`, `src/analytics.ts` |
| SEO plugins | Rank Math (free/Pro) and All in One SEO (free/Pro), detected per site or set by hand | `src/wp.ts` |
| Logins | Email + password, sessions in D1. Roles: agency admin, agency editor, client owner, client viewer | `src/auth.ts`, `src/routes/` |
| Client portal | Results, goals, changes, approvals (approve themselves if you allow it), reports, roundups, their own viewers. Never costs | `src/routes/portal.ts`, `public/app.js` |
| Safety | Per-site run lock, AI spend caps with pause, kill switch, encrypted app passwords, verified WordPress writes | `src/do.ts`, `src/caps.ts`, `src/crypto.ts` |
| Landing page | Public page at `/` with features, how it works, pricing (free during early access) and a request-access form. The app lives at `/app` | `public/landing.html`, `src/routes/public.ts` |
| Access requests | Sign-ups from the landing page land in **Access requests** in the app. Rate-limited, spam-trapped, agency-only | `src/routes/public.ts` |
| Client global prompt | Per-client standing instructions (tone, words to use or avoid, audience) in **Brand voice**. Added to every AI call for that client; the global SEO rules still win on conflict. Never shown in the client portal | `src/voice.ts`, `src/agents/common.ts` |
| Billing | Off by default (free). Set `BILLING_REQUIRED=1` once Razorpay is set up and runs then need an active subscription | `src/billing.ts` |

## Quick start (local, no keys needed)

```bash
nvm use 24                 # cf requires Node >= 22.18
npm install
printf 'ADMIN_TOKEN=local-dev-token\nENCRYPTION_KEY=local-dev-key\nDEMO_MODE=1\n' > .dev.vars
npm run dev:demo           # http://127.0.0.1:8787 (landing) and /app (the app)
```

In another terminal, on a fresh local database:

```bash
ADMIN_TOKEN=local-dev-token npm run smoke
```

The smoke test uses demo WordPress fixtures and a mock AI. It runs the full weekly cycle, approves,
undoes, switches to auto-apply and runs again, checks alerts, roundups and goals, then signs in as a
client and confirms it can't see agency data. Open http://127.0.0.1:8787/app and use the admin token
`local-dev-token` under "First setup".

Demo data only exists when `DEMO_MODE=1`, which only `npm run dev:demo` passes through. A deployed
Worker never has it, so production never seeds demo clients and always talks to real WordPress sites.
`npm run dev` runs the same app without demo mode.

`npm test` runs the unit and API tests (no server needed).

## Deploy to Cloudflare

```bash
cf auth login
cf d1 create seo-pilot-db
cf r2 bucket create seo-pilot-reports
cf queues create seo-pilot-jobs
SEPILOT_FIRST_DEPLOY=1 npm run deploy   # first deploy only (creates the SiteLock class)
npm run deploy                          # every deploy after that
```

With Workers Builds (Git integration), set the build command to `npm run build` and the deploy
command to `npx cf deploy --prebuilt` (previews: `npx cf previews deploy --prebuilt`). The project
builds with the `cf` CLI, so `npx wrangler deploy` fails.

The database schema applies itself on the first request after a deploy (every migration is idempotent).

If `weexalate.com` is not on Cloudflare yet, remove the `domains` entry in `cloudflare.config.ts`
and use the `*.workers.dev` address until it is.

Secrets (never in git):

```bash
npx wrangler secret put ENCRYPTION_KEY --name weexalate-seo-pilot     # long random string; keep it, it unlocks saved app passwords
npx wrangler secret put ADMIN_TOKEN --name weexalate-seo-pilot        # long random string; first sign-in only
npx wrangler secret put CLINE_API_KEY --name weexalate-seo-pilot      # enough on its own
npx wrangler secret put ANTHROPIC_API_KEY --name weexalate-seo-pilot  # optional; tried first, Cline is the fallback
npx wrangler secret put GSC_SERVICE_ACCOUNT_JSON --name weexalate-seo-pilot   # optional; Search Console + GA4
npx wrangler secret put RESEND_API_KEY --name weexalate-seo-pilot     # optional; emails roundups
npx wrangler secret put ROUNDUP_FROM_EMAIL --name weexalate-seo-pilot # e.g. "SEO Pilot <reports@yourdomain.com>"
npx wrangler secret put RAZORPAY_WEBHOOK_SECRET --name weexalate-seo-pilot    # later, with billing
```

Workers plan: password sign-in hashes with PBKDF2 (100k rounds). That can go over the Free plan's
10 ms CPU limit per request; if sign-in fails with a CPU-limit error, move to Workers Paid ($5/month).

## First sign-in

1. Open `/app`, expand **First setup**, paste `ADMIN_TOKEN`.
2. **Team & logins → Add login**: create yourself as Agency admin. Note the temporary password.
3. Sign out, sign in with your email and the temporary password, choose your own.
4. From then on use your email login. Keep `ADMIN_TOKEN` secret as a break-glass key.

Client logins: open the client → **Client access → Add client login**. Send them the email and the
temporary password yourself; they choose their own on first sign-in.

## WordPress side (once per client site)

1. Install **Rank Math** or **All in One SEO** (free versions work).
2. Rank Math only: upload `wordpress/weexalate-seo-pilot-rest-meta.php` to `wp-content/mu-plugins/`.
   AIOSEO needs no extra plugin; its REST field is built in.
3. Create an Editor user and an Application Password for it (Users → Profile → Application Passwords).
   AIOSEO only: the user also needs AIOSEO's page settings permission (AIOSEO → Access Control). If
   meta writes fail with a permission error, give that role access there or use an Administrator user.
4. Connect the site in **Connect a client**, then **Test WP connection**. The SEO plugin is detected then.

## Search Console and GA4

One Google Cloud service account serves both. Put its JSON key in `GSC_SERVICE_ACCOUNT_JSON`.
For each client:

- Search Console: add the service account's email as a user on the property; enter the property
  (`sc-domain:example.com` or `https://example.com/`) in the client's connection settings.
- GA4: Admin → Property access management → add the same email as **Viewer**; enter the numeric
  property id (e.g. `123456789`).

## Automation modes

Client → **Automation**:

- **Approve first** (default): drafts wait in the approvals queue.
- **Auto-apply**: changes go live in the same run, logged with one-click undo in **Changes**.
  Pages listed as protected still wait. Start with titles on auto and posts on approve.
- **Off**: that agent step is skipped.

You can also let the client owner approve in their portal, set alert thresholds, roundup emails and
monthly goals there.

## Billing switch

Billing is off: every client runs free. When Razorpay is ready, set the `RAZORPAY_WEBHOOK_SECRET`
secret, point the Razorpay webhook at `/api/webhooks/razorpay`, then run
`npx wrangler secret put BILLING_REQUIRED --name weexalate-seo-pilot` with the value `1`. From then on a client needs an active subscription for runs to start.
