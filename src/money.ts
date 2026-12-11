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
  'claude-haiku-5-5': { in: 10, out: 50 },    // $0.10 / $0.50 per MTok (prompts up to 100K tokens)
  'claude-sonnet-5-5': { in: 200, out: 1000 }, // $2 / $10 per MTok
  'deepseek/deepseek-chat': { in: 28, out: 42 }, // Cline pass-through, approximate
};

/** Convert a USD-cents token cost to paise at the configured USD→INR rate. */
export function usdCentsToPaise(usdCents: number, usdInr: number): number {
  return Math.round(usdCents * usdInr);
}
