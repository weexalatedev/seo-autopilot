export function newId(prefix: string): string {
  const raw = crypto.randomUUID().replace(/-/g, '');
  return `${prefix}_${raw.slice(0, 20)}`;
}

/** IST date string YYYY-MM-DD for spend ledger day buckets (IST = UTC+5:30, no DST). */
export function istDate(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  return ist.toISOString().slice(0, 10);
}

/** IST month string YYYY-MM for spend cap windows. */
export function istMonth(now: Date = new Date()): string {
  return istDate(now).slice(0, 7);
}
