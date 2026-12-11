// Cron Triggers — the agency's weekly rhythm (IST = UTC+5:30, no DST):
//   Mon 09:00 IST → "30 3 * * 1"  → full run (audit → strategist → meta drafts)
//   Wed 09:00 IST → "30 3 * * 3"  → content drafts from the calendar
//   Fri 17:00 IST → "30 11 * * 5" → weekly report

import type { Env } from './types';
import { many } from './db';
import { startRun } from './pipeline';

async function runForAllClients(env: Env, type: 'full' | 'content' | 'report'): Promise<number> {
  const clients = await many<{ id: string }>(
    env.DB,
    "SELECT id FROM clients WHERE status = 'active' AND kill_switch = 0"
  );
  let started = 0;
  for (const c of clients) {
    try {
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
