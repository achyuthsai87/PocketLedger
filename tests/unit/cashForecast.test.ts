import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { cashForecast, estimatePay, usualMonth } from '@/domain/cashForecast';
import { DEFAULT_PERIOD_PREFS, addDays } from '@/domain/dates';
import type { PaySchedule } from '@/domain/payday';
import type { SafeToSpendInput } from '@/domain/safeToSpend';
import type { RecurringRule } from '@/domain/types';

const TODAY = '2026-12-10';
const on15: PaySchedule = { frequency: 'monthly', days: [15], weekend: 'same' };
let n = 0;
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: `r${++n}`, name: 'Rent', kind: 'expense', amountMinor: 10_000, frequency: 'monthly', startDate: '2026-12-14', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});

/** Paid 2,000 / 2,100 / 1,900 on the last three paydays; 930 of groceries each month. */
function setup() {
  const b = new Book();
  const chk = b.account('Checking', 'checking');
  const sav = b.account('Ally Savings', 'savings', 500_000);
  for (const [date, amount] of [['2026-09-15', 200_000], ['2026-10-15', 210_000], ['2026-11-16', 190_000]] as const) {
    b.entry({ type: 'income', accountId: chk.id, amountMinor: amount, date, categoryId: 'sys-salary' });
  }
  for (const date of ['2026-09-20', '2026-10-20', '2026-11-20']) b.entry({ type: 'expense', accountId: chk.id, amountMinor: 93_000, date, categoryId: 'sys-groceries' });
  return { b, chk, sav };
}
const run = (b: Book, o: Partial<SafeToSpendInput> = {}) => cashForecast({
  state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, payday: on15, ...o,
});

describe('pay estimate', () => {
  it('reads the pay recorded near each recent payday as a range', () => {
    const { b } = setup();
    expect(estimatePay(b.state, 'USD', on15, TODAY)).toEqual({ lowMinor: 190_000, typicalMinor: 200_000, highMinor: 210_000, count: 3 });
    expect(estimatePay(b.state, 'USD', { frequency: 'monthly', days: [1] }, TODAY)).toBeNull(); // nothing near the 1st
  });
});

describe('a usual month', () => {
  it('averages the last three completed months: in, bills and loans, to savings, everyday', () => {
    const { b, chk, sav } = setup();
    const loan = b.account('Car loan', 'auto_loan', -1_000_000);
    const card = b.account('Visa', 'credit_card', 0);
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 30_000, date: '2026-10-05' });
    b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 60_000, date: '2026-11-01' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 9_000, date: '2026-11-03', categoryId: 'sys-dining' });
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 9_000, date: '2026-11-25' }); // paying the card isn't spending again
    const u = usualMonth(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS)!;
    expect(u.months.map((m) => m.start)).toEqual(['2026-09-01', '2026-10-01', '2026-11-01']);
    expect(u.inMinor).toBe(200_000);
    expect(u.billsMinor).toBe(10_000);
    expect(u.goalsMinor).toBe(20_000);
    expect(u.everydayMinor).toBe(96_000);
    expect(u.netMinor).toBe(200_000 - 10_000 - 20_000 - 96_000);
    expect(u.everydayPerDayMinor).toBe(Math.round(288_000 / 91));
  });

  it('is empty with nothing recorded yet', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000);
    expect(usualMonth(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS)).toBeNull();
  });
});

describe('cash forecast', () => {
  it('runs to the end of next month, spends the usual pace each day and counts only the low end of the pay', () => {
    const { b } = setup();
    const f = run(b);
    expect(f.to).toBe('2027-01-31');
    expect(f.paydays).toEqual(['2026-12-15', '2027-01-15']);
    expect(f.pay?.lowMinor).toBe(190_000);
    const pays = f.events.filter((e) => e.kind === 'pay');
    expect(pays).toHaveLength(2);
    expect(pays[0]).toMatchObject({ date: '2026-12-15', amountMinor: 190_000, estimated: true, range: { lowMinor: 190_000, highMinor: 210_000 } });
    const pace = f.paceMinor!;
    expect(pace).toBe(Math.round(279_000 / 91));
    const at = (d: string) => f.points.find((p) => p.date === d)!.balanceMinor;
    expect(at(TODAY)).toBe(f.startMinor);
    expect(at('2026-12-14')).toBe(f.startMinor - 4 * pace);
    expect(at('2026-12-15')).toBe(f.startMinor - 5 * pace + 190_000);
    expect(f.status).toBe('ok');
    expect(f.stayAbove).toBeNull();
  });

  it('finds the lowest point before payday and offers two ways to stay above zero', () => {
    const { b, chk, sav } = setup();
    const recurring = [
      rule({ accountId: chk.id, amountMinor: 320_000, endDate: '2026-12-31' }), // a big bill on the 14th
      rule({ accountId: chk.id, kind: 'transfer', toAccountId: sav.id, name: 'To goals', amountMinor: 10_000, startDate: '2026-12-12' }),
    ];
    const f = run(b, { recurring });
    expect(f.lowest.date).toBe('2026-12-14');
    expect(f.lowest.balanceMinor).toBeLessThan(0);
    expect(f.status).toBe('short');
    const { slowDown, fromSavings } = f.stayAbove!;
    expect(fromSavings).toMatchObject({ fromAccountId: sav.id, toAccountId: chk.id, byDate: '2026-12-13', usesGoalMoney: false });
    expect(fromSavings!.amountMinor % 1_000).toBe(0);
    expect(fromSavings!.amountMinor).toBeGreaterThanOrEqual(-f.lowest.balanceMinor);
    expect(slowDown!.skipped.map((e) => e.label)).toEqual(['To goals']);
    expect(slowDown!.paceMinor).toBeLessThan(f.paceMinor!);
    expect(slowDown!.newLowestMinor).toBeGreaterThanOrEqual(0);
    expect(slowDown!.paceMinor % 100).toBe(0); // a whole amount a day
  });

  it('uses a recurring income rule near a payday instead of an estimate', () => {
    const { b, chk } = setup();
    const f = run(b, { recurring: [rule({ accountId: chk.id, kind: 'income', name: 'Acme Co.', amountMinor: 205_000, startDate: '2026-12-15' })] });
    const pays = f.events.filter((e) => e.kind === 'pay');
    expect(pays.map((e) => [e.date, e.label, e.amountMinor, e.estimated])).toEqual([
      ['2026-12-15', 'Acme Co.', 205_000, false],
      ['2027-01-15', 'Acme Co.', 205_000, false],
    ]);
  });

  it('counts no pay for "it varies" or no payday, and says so', () => {
    const { b } = setup();
    for (const payday of [undefined, { frequency: 'varies' } as PaySchedule]) {
      const f = run(b, { payday });
      expect(f.paydays).toEqual([]);
      expect(f.events.some((e) => e.kind === 'pay')).toBe(false);
      if (payday) expect(f.limitations.some((l) => /payday/i.test(l))).toBe(true); // no payday at all is a link on the screen
      // Without pay the balance only goes down.
      expect(f.lowest.date).toBe(f.to);
      expect(f.points.every((p, i) => i === 0 || p.balanceMinor <= f.points[i - 1]!.balanceMinor)).toBe(true);
    }
  });

  it('reports dipping into the cushion separately from going below zero', () => {
    const { b } = setup();
    const low = run(b).lowest.balanceMinor;
    expect(low).toBeGreaterThan(0);
    expect(run(b, { cushionMinor: low }).status).toBe('ok');
    const f = run(b, { cushionMinor: low + 1 });
    expect(f.status).toBe('cushion');
    expect(addDays(f.from, 0)).toBe(TODAY);
  });
});

describe('spending by day', () => {
  it('runs this month to today and last month by day, ending at the month totals', async () => {
    const { spendingByDay } = await import('@/domain/monthStory');
    const { b, chk } = setup();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 5_000, date: '2026-12-03', categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 2_000, date: '2026-12-10', categoryId: 'sys-dining' });
    const s = spendingByDay(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS);
    expect(s.days).toBe(31);
    expect(s.current).toHaveLength(10);
    expect(s.current[1]).toBe(0);
    expect(s.current[2]).toBe(5_000);
    expect(s.current[9]).toBe(7_000);
    expect(s.previous).toHaveLength(30);
    expect(s.previous[18]).toBe(0);
    expect(s.previous[19]).toBe(93_000); // groceries on Nov 20
    expect(spendingByDay(new Book().state, 'USD', TODAY, DEFAULT_PERIOD_PREFS).previous).toEqual([]);
  });
});

describe('forecast gaps closed in the audit', () => {
  it('counts money already recorded for a date after the Safe to spend period', () => {
    const { b, chk } = setup();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 45_000, date: '2027-01-05', categoryId: 'sys-groceries', description: 'Booked flight' });
    const f = run(b);
    expect(f.events).toContainEqual(expect.objectContaining({ date: '2027-01-05', kind: 'recorded', amountMinor: -45_000 }));
  });

  it('puts a bill charged to a card on that card’s next due date', () => {
    const { b } = setup();
    const visa = b.account('Visa', 'credit_card', 0, { debt: { statementCloseDay: 25, paymentDueDay: 18 } });
    const f = run(b, { recurring: [rule({ accountId: visa.id, name: 'Streaming', amountMinor: 1_599, startDate: '2026-12-14' })] });
    expect(f.events).toContainEqual(expect.objectContaining({ date: '2027-01-18', kind: 'card', amountMinor: -1_599, estimated: true, label: 'Streaming (paid with Visa)' }));
  });

  it('says so when a card has no statement or due day to place its bills', () => {
    const { b } = setup();
    const visa = b.account('Visa', 'credit_card', 0);
    const f = run(b, { recurring: [rule({ accountId: visa.id, name: 'Streaming', amountMinor: 1_599 })] });
    expect(f.events.some((e) => e.label.startsWith('Streaming'))).toBe(false);
    expect(f.limitations.join(' ')).toMatch(/charged to Visa/);
  });
});
