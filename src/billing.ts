// Billing switch. Off by default: every active client runs for free.
// Turn it on later by setting BILLING_REQUIRED=1 after Razorpay is set up; then a client
// needs an active Razorpay subscription before agents run for them.

import type { Env } from './types';
import { one } from './db';

export function billingRequired(env: Env): boolean {
  return env.BILLING_REQUIRED === '1';
}

/** null when the client may run; otherwise a plain-language reason. */
export async function billingBlock(env: Env, clientId: string): Promise<string | null> {
  if (!billingRequired(env)) return null;
  const sub = await one(env.DB, "SELECT id FROM subscriptions WHERE client_id = ?1 AND status = 'active' LIMIT 1", clientId);
  return sub ? null : 'billing is on and this client has no active subscription';
}
