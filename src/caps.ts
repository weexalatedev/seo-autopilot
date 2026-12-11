import { istDate, istMonth } from './ids';

export class KillSwitchError extends Error {
  constructor() { super('kill switch is ON for this client'); }
}
export class CapExceededError extends Error {
  constructor(public kind: 'daily' | 'monthly', public spentPaise: number, public capPaise: number) {
    super(`${kind} AI cost cap reached (₹${(spentPaise / 100).toFixed(0)} / ₹${(capPaise / 100).toFixed(0)})`);
  }
}

export async function monthlySpendPaise(db: D1Database, clientId: string, month = istMonth()): Promise<number> {
  const r = await db
    .prepare('SELECT COALESCE(SUM(cost_paise),0) AS s FROM ai_spend WHERE client_id = ?1 AND substr(date,1,7) = ?2')
    .bind(clientId, month)
    .first<{ s: number }>();
  return r?.s ?? 0;
}

export async function dailySpendPaise(db: D1Database, clientId: string, date = istDate()): Promise<number> {
  const r = await db
    .prepare('SELECT COALESCE(SUM(cost_paise),0) AS s FROM ai_spend WHERE client_id = ?1 AND date = ?2')
    .bind(clientId, date)
    .first<{ s: number }>();
  return r?.s ?? 0;
}

export interface CapCheck {
  ok: boolean;
  reason?: 'kill_switch' | 'daily' | 'monthly';
  spentPaise: number;
  capPaise: number;
}

/**
 * Hard caps in D1 (blueprint §03): cap hit = run pauses + agency gets pinged.
 * `estimatedCostPaise` is a rough upper bound for the next AI call so a single
 * huge call cannot quietly blow through the remaining headroom.
 */
export async function checkCaps(
  db: D1Database,
  client: { kill_switch: number; ai_cap_monthly: number; ai_cap_daily: number },
  clientId: string,
  estimatedCostPaise: number
): Promise<CapCheck> {
  if (client.kill_switch) {
    return { ok: false, reason: 'kill_switch', spentPaise: 0, capPaise: 0 };
  }
  const mSpend = await monthlySpendPaise(db, clientId);
  if (mSpend + estimatedCostPaise > client.ai_cap_monthly) {
    return { ok: false, reason: 'monthly', spentPaise: mSpend, capPaise: client.ai_cap_monthly };
  }
  const dSpend = await dailySpendPaise(db, clientId);
  if (dSpend + estimatedCostPaise > client.ai_cap_daily) {
    return { ok: false, reason: 'daily', spentPaise: dSpend, capPaise: client.ai_cap_daily };
  }
  return { ok: true, spentPaise: mSpend, capPaise: client.ai_cap_monthly };
}
