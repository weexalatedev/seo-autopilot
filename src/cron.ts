// Cron Triggers — the agency's weekly rhythm (IST = UTC+5:30, no DST):
//   Mon 09:00 IST → "30 3 * * 1"  → full run (audit → strategist → meta drafts, auto-apply where on)
//   Wed 09:00 IST → "30 3 * * 3"  → content drafts from the calendar
//   Fri 17:00 IST → "30 11 * * 5" → weekly report + results + alerts + roundup
// Each client can switch any of the three off in its Automation settings.

import type { Env } from './types';
import { many } from './db';
import { startRun } from './pipeline';
import { getSettings } from './settings';
import { checkAlerts } from './alerts';

type RunKind = 'full' | 'content' | 'report';

export async function runForAllClients(env: Env, type: RunKind): Promise<number> {
  const clients = await many<{ id: string }>(
    env.DB,
    "SELECT id FROM clients WHERE status = 'active' AND kill_switch = 0"
  );
  let started = 0;
  for (const c of clients) {
    try {
      const s = await getSettings(env, c.id);
      const on = type === 'full' ? s.run_full : type === 'content' ? s.run_content : s.run_report;
      if (!on) {
        // Reports are off for this client, but alerts still get checked on Fridays.
        if (type === 'report') await checkAlerts(env, c.id).catch(() => undefined);
        continue;
      }
      await startRun(env, { clientId: c.id, type, triggeredBy: 'cron' });
      started++;
    } catch {
      // one client failing to start must not block the others
    }
  }
  return started;
}

export async function cronScheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
  const day = new Date().getUTCDay(); // 0 Sun … 6 Sat
  if (day === 1) await runForAllClients(env, 'full');
  else if (day === 3) await runForAllClients(env, 'content');
  else if (day === 5) await runForAllClients(env, 'report');
}
