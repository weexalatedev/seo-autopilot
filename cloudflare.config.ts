// WeExalate SEO Pilot — Cloudflare Workers configuration (cf CLI).
// Resources are matched by name at deploy time; create them once:
//   cf d1 create seo-pilot-db && cf r2 bucket create seo-pilot-reports && cf queues create seo-pilot-jobs
// Secrets are declared here and provided per environment:
//   local dev → .dev.vars   |   production → wrangler secret put / cf deploy --secrets-file

import { defineConfig, bindings, triggers } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'weexalate-seo-pilot',
    compatibilityDate: '2026-12-01',
    entrypoint,
    exports: {
      // Declares the DO class provisioned with SQLite storage (declarative, no migrations).
      SiteLock: { type: 'durable-object', state: 'created', storage: 'sqlite' },
    },
    // Static assets (the admin UI in ./public) are emitted by the Vite plugin;
    // `bindings.assets()` below exposes them to the Worker for fallback serving.
    triggers: [
      // Agent pipeline: one step per message.
      triggers.queue({ name: 'seo-pilot-jobs', maxBatchSize: 5, maxRetries: 2, retryDelay: 30 }),
      // Weekly rhythm, IST (UTC+5:30): Mon 09:00 full · Wed 09:00 content · Fri 17:00 report.
      triggers.scheduled({ schedule: '30 3 * * 1' }),
      triggers.scheduled({ schedule: '30 3 * * 3' }),
      triggers.scheduled({ schedule: '30 11 * * 5' }),
    ],
    env: {
      DB: bindings.d1({ name: 'seo-pilot-db' }),
      REPORTS: bindings.r2({ name: 'seo-pilot-reports' }),
      JOBS: bindings.queue({ name: 'seo-pilot-jobs' }),
      SITE_LOCK: process.env.SEPILOT_FIRST_DEPLOY === '1' ? false : bindings.durableObject({ worker: 'weexalate-seo-pilot', exportName: 'SiteLock' }),
      // Secrets (values from .dev.vars locally; from wrangler secrets in production)
      ADMIN_TOKEN: bindings.secret(),
      ENCRYPTION_KEY: bindings.secret(),
      ANTHROPIC_API_KEY: bindings.secret(),
      CLINE_API_KEY: bindings.secret(),
      CLINE_MODEL: bindings.secret(),
      RAZORPAY_WEBHOOK_SECRET: bindings.secret(),
      GSC_SERVICE_ACCOUNT_JSON: bindings.secret(),
      // Demo data and WordPress fixtures: local only. `npm run dev:demo` reads DEMO_MODE=1 from .dev.vars.
      // Never declared for a deploy, so production can't seed demo data.
      DEMO_MODE: process.env.SEPILOT_DEMO === '1' ? bindings.secret() : false,
    },

    domains: [
      'seo.weexalate.com',
    ],
  },
});
