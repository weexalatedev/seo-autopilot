/** All money is stored as integer paise (₹1 = 100). Never floats. */
export function rupees(n: number): number {
  return Math.round(n * 100);
}

export function toRupees(paise: number): number {
  return paise / 100;
}

export function formatINR(paise: number): string {
  const v = paise / 100;
  return '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** Model list prices in USD cents per million tokens (in/out). Verify before quoting a client. */
export const MODEL_PRICES_USD_CENTS_PER_MTOK: Record<string, { in: number; out: number }> = {
  'claude-3-5-haiku-latest': { in: 80, out: 400 },
  'claude-sonnet-4-5': { in: 300, out: 1500 },
  'deepseek/deepseek-chat': { in: 28, out: 42 }, // Cline pass-through, approximate
};

/** Convert a USD-cents token cost to paise at the configured USD→INR rate. */
export function usdCentsToPaise(usdCents: number, usdInr: number): number {
  return Math.round(usdCents * usdInr);
}
