# WeExalate SEO Pilot

Done-for-you SEO, run by agents. **Sold as results, not as software.**
Built on Cloudflare per the blueprint: Workers + Hono · D1 · Queues · Durable Objects · R2 · Cron.

> The full product blueprint is served at /blueprint.html (included in public/).
> This repo implements the weeks 1-2 MVP scope — connect WP → agents → approvals queue → agent log —
> plus the architecture skeleton (queues, DO lock, caps, kill switch, Razorpay webhook) that later weeks plug into.

## What's implemented

| Blueprint piece | Where | Status |
|---|---|---|
| 5 agents (Auditor, Strategist, Meta, Content, Reporter) | `src/agents/` | ✅ wired as queue steps |
| One step per queue message (never a long request) | `src/pipeline.ts`, `src/queue.ts` | ✅ |
| Per-site run lock (two runs never edit one post) | `src/do.ts` (Durable Object) | ✅ |
| Cron: Mon 9:00 IST full · Wed content · Fri 17:00 report | `src/cron.ts` | ✅ |
| D1 schema (12 tables incl. ai_spend ledger + approvals) | `migrations/0001_init.sql` | ✅ |
| Voice Card, versioned, agency-only edit | `src/agents/common.ts` | ✅ |
| Strict-JSON agents, retry once, validated (title <60, desc 120–155, no invented prices) | `src/ai.ts`, `src/validate.ts` | ✅ |
| Model split: Haiku volume, Sonnet thinking; fallback Cline → DeepSeek | `src/ai.ts` | ✅ (+ deterministic mock for dev) |
| Hard AI caps per client, pause + alert, never overspend | `src/caps.ts` | ✅ |
| Kill switch per client, one click | `POST /api/clients/:id/kill-switch` | ✅ |
| Approvals queue: before → after, edit-in-place, approve/reject | `src/routes/work.ts` | ✅ |
| WP REST + Rank Math meta writes: read-before-write, re-save, verify (never retry blind) | `src/wp.ts` | ✅ |
| App passwords AES-GCM-encrypted, never shown again, never logged | `src/crypto.ts` | ✅ |
| GSC via service account (share access, not passwords) | `src/gsc.ts` | ✅ |
| Weekly client report + PDF into R2 | `src/agents/reporter.ts`, `src/pdf.ts` | ✅ |
| Razorpay Subscriptions webhook (HMAC-verified) | `POST /api/webhooks/razorpay` | ✅ |
| Agency admin UI (client portal = weeks 3–4) | `public/` | ✅ |

---

In another terminal:

```bash
ADMIN_TOKEN=local-dev-token npm run smoke
```

The smoke test seeds a demo pilot client (`demo.wp.local` fixtures + mock AI provider), runs the
full weekly cycle (audit → strategist → meta drafts → report), approves and publishes a draft, and
rejects the rest. Open http://127.0.0.1:8787 and sign in with `local-dev-token`.

Local dev defaults (set in `cloudflare.config.ts` when `mode === 'dev'`): `ADMIN_TOKEN=local-dev-token`,
`ENCRYPTION_KEY=dev-encryption-key`, `DEMO_MODE=1`. No real WordPress site and no AI keys are needed;
add `ANTHROPIC_API_KEY` (or `CLINE_API_KEY`) locally to exercise real model calls.

## Quick start (local, no keys needed)

```bash
nvm use 24                 # cf requires Node >= 22.18
npm install
npm run dev                # cf dev on http://127.0.0.1:8787
```

In another terminal:

```bash
ADMIN_TOKEN=local-dev-token npm run smoke
```

## Deploy to Cloudflare

```bash
nvm use 24
npm install -g cf           # if not installed
cf auth login               # browser link + one-time code
npm run deploy              # cf deploy (creates/updates the Worker)
```

The `SITE_LOCK` Durable Object binds to this same Worker, so the very first deploy has to run
without it, then once more with it:

```bash
SEPILOT_FIRST_DEPLOY=1 npm run deploy   # first deploy only: creates the Worker + SiteLock class
npm run deploy                          # every deploy after that
```

If `weexalate.com` is not on Cloudflare yet, remove the `domains` entry in `cloudflare.config.ts`
and use the `*.workers.dev` address until it is.

Provision resources (names match `cloudflare.config.ts`):

```bash
cf d1 create seo-pilot-db
cf r2 bucket create seo-pilot-reports
cf queues create seo-pilot-jobs
```

Secrets (production values — never in git):

```bash
npx wrangler secret put ANTHROPIC_API_KEY --name weexalate-seo-pilot
npx wrangler secret put ENCRYPTION_KEY --name weexalate-seo-pilot      # long random string
npx wrangler secret put ADMIN_TOKEN --name weexalate-seo-pilot         # your dashboard login token
npx wrangler secret put RAZORPAY_WEBHOOK_SECRET --name weexalate-seo-pilot
npx wrangler secret put GSC_SERVICE_ACCOUNT_JSON --name weexalate-seo-pilot   # optional
npx wrangler secret put CLINE_API_KEY --name weexalate-seo-pilot       # Cline key (api.cline.bot) — enough on its own
npx wrangler secret put CLINE_MODEL --name weexalate-seo-pilot         # optional, default deepseek/deepseek-chat
```

With only `CLINE_API_KEY` set, every agent call goes to Cline. With both keys set, Anthropic is tried
first and Cline is the fallback.

## WordPress side (once per client site)

1. Install Rank Math (free) and finish its setup wizard.
2. Upload `wordpress/weexalate-seo-pilot-rest-meta.php` to `wp-content/mu-plugins/`. Rank Math's
   title, description and focus keyword are not visible to the REST API without it, so meta approvals
   would fail their verification.
3. Create an Editor user (e.g. `weexalate-seo`) and an Application Password for it
   (Users → Profile → Application Passwords). Connect the site in the dashboard with that user.

Domain: point `seo.weexalate.com` at the Worker (Workers custom domain via dashboard or `cf` DNS
+ route commands). UI, API and blueprint live on that one hostname.

## The one rule that protects everything

**Agents create drafts, never live changes.** Every generated change lands in the approvals queue
with before → after. Approval publishes to WordPress and verifies the write. Rejection is logged
with your reason. That rule is enforced in code (`src/routes/work.ts`), not in a policy doc.

## Roadmap (blueprint §11)

- **W3–4:** Clerk orgs per client, client read-only portal, hard multi-tenancy tests.
- **W5–6:** Razorpay Plans + hosted checkout, GA4, failed-payment flow (email → 3-day retry → pause at 7 days).
- **W7–8:** onboarding polish, sales page, 2 more pilots, then raise the price.

> The full product blueprint is served at `/blueprint.html` (included in `public/`).
> This repo implements the **weeks 1–2 MVP scope** — connect WP → agents → approvals queue →
> agent log — plus the architecture skeleton (queues, DO lock, caps, kill switch, Razorpay
> webhook) that the later weeks plug into.

