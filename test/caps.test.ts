import { describe, it, expect } from 'vitest';
import { checkCaps } from '../src/caps';
import { istDate, istMonth } from '../src/ids';

const month = istMonth();
const today = istDate();
const yesterday = new Date(new Date(today + 'T00:00:00Z').getTime() - 86400_000).toISOString().slice(0, 10);

/** Tiny in-memory stand-in for D1 covering the two aggregate queries caps.ts uses. */
function fakeDb(spendRows: { date: string; cost_paise: number }[]) {
  return {
    prepare(sql: string) {
      return {

        bind(...binds: unknown[]) {
          return {
            async first<T>(): Promise<T | null> {
              if (sql.includes('substr(date,1,7)')) {
                const month = binds[1] as string;
                const s = spendRows.filter((r) => r.date.slice(0, 7) === month).reduce((a, r) => a + r.cost_paise, 0);
                return { s } as T;
              }
              if (sql.includes('date =')) {
                const day = binds[1] as string;
                const s = spendRows.filter((r) => r.date === day).reduce((a, r) => a + r.cost_paise, 0);
                return { s } as T;
              }
              return null;
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

const CLIENT = { kill_switch: 0, ai_cap_monthly: 180000, ai_cap_daily: 12000 }; // Growth: ₹1,800/mo, ₹120/day

describe('cost caps (blueprint §03)', () => {
  it('allows spend under the caps', async () => {
    const db = fakeDb([{ date: today, cost_paise: 5000 }]); // ₹50 today, ₹50 this month
    const r = await checkCaps(db, CLIENT, 'cli_x', 200);
    expect(r.ok).toBe(true);
  });

  it('pauses when the monthly cap would be crossed', async () => {
    const db = fakeDb([{ date: `${month}-28`, cost_paise: 179000 }, { date: `${month}-01`, cost_paise: 500 }]);
    const r = await checkCaps(db, CLIENT, 'cli_x', 2000); // 179500 + 2000 > 180000
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('monthly');
  });

  it('pauses when the daily cap would be crossed', async () => {
    const db = fakeDb([{ date: today, cost_paise: 11900 }, { date: yesterday, cost_paise: 100 }]);
    const r = await checkCaps(db, CLIENT, 'cli_x', 200);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('daily');
  });

  it('kill switch wins over everything', async () => {
    const db = fakeDb([]);
    const r = await checkCaps(db, { ...CLIENT, kill_switch: 1 }, 'cli_x', 0);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('kill_switch');
  });
});
