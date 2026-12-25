import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { moneyFlow, periodRecords, regulars, spendingPace, weekdayPattern } from '@/domain/monthStory';
import { budgetTotals, elapsedShare, unbudgetedSpending, type BudgetProgress } from '@/domain/budgets';
import { goalTotals, type GoalProgress } from '@/domain/goals';
import { addDays, customPeriod, DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import type { PeriodSummary } from '@/domain/reports';
import type { Budget, Goal } from '@/domain/types';

const today = '2026-12-17';

function book() {
  const b = new Book();
  const accountId = b.account('Bank', 'checking', 1_000_000).id;
  const buy = (date: string, amountMinor: number, merchant = 'Shop', categoryId = 'sys-shopping') =>
    b.entry({ type: 'expense', accountId, categoryId, date, amountMinor, merchant });
  return { b, accountId, buy };
}

const summary = (income: number, spending: number): PeriodSummary => ({
  currency: 'USD', income, grossSpending: spending, refunds: 0, spending, netCashFlow: income - spending,
  savingsRate: income ? (income - spending) / income : null, interest: 0, fees: 0, debtRepayments: 0, movedToSavings: 0, entryCount: 1,
});

describe('moneyFlow', () => {
  it('splits income into kept and the largest categories, rolling the rest up', () => {
    const rows = [5, 4, 3, 2, 1, 1].map((n, i) => ({ categoryId: 'c' + i, amountMinor: n * 1_000 }));
    const f = moneyFlow(summary(100_000, 16_000), rows)!;
    expect(f.keptMinor).toBe(84_000);
    expect(f.keptPerHundred).toBe(84);
    expect(f.parts.map((p) => p.categoryId)).toEqual(['c0', 'c1', 'c2', 'c3', null]);
    expect(f.parts.reduce((s, p) => s + p.amountMinor, 0) + f.keptMinor).toBe(100_000);
  });

  it('shows five categories rather than rolling up a single leftover one', () => {
    const rows = [5, 4, 3, 2, 1].map((n, i) => ({ categoryId: 'c' + i, amountMinor: n * 1_000 }));
    expect(moneyFlow(summary(100_000, 15_000), rows)!.parts).toHaveLength(5);
  });

  it('still shows where money went when spending was over income, or nothing came in', () => {
    expect(moneyFlow(summary(10_000, 12_000), [{ categoryId: 'a', amountMinor: 12_000 }])).toMatchObject({ totalMinor: 12_000, overMinor: 2_000, keptMinor: 0 });
    expect(moneyFlow(summary(0, 1_000), [{ categoryId: 'a', amountMinor: 1_000 }])).toMatchObject({ totalMinor: 1_000, overMinor: 1_000, keptPerHundred: 0 });
  });

  it('declines when nothing happened or a category is a net refund', () => {
    expect(moneyFlow(summary(0, 0), [])).toBeNull();
    expect(moneyFlow(summary(10_000, 1_000), [{ categoryId: 'a', amountMinor: 2_000 }, { categoryId: 'b', amountMinor: -1_000 }])).toBeNull();
  });
});

describe('weekdayPattern', () => {
  it('averages each weekday over eight weeks and leaves out large one-offs', () => {
    const { b, buy } = book();
    // 2026-12-12 is a Saturday. Every Saturday for 8 weeks: 2,000; every Monday: 500.
    for (let w = 0; w < 8; w++) {
      buy(addDays('2026-12-12', -7 * w), 2_000);
      buy(addDays('2026-12-14', -7 * w), 500);
    }
    buy('2026-10-01', 100); // history reaches back before the window
    buy('2026-12-02', 100_000, 'Landlord'); // rent, far over a quarter of the window
    const w = weekdayPattern(b.state, 'USD', today)!;
    expect(w.leftOut).toBe(1);
    expect(w.top).toBe(6);
    expect(w.averages[6]).toBe(2_000);
    expect(w.averages[1]).toBe(500);
    expect(w.othersMinor).toBe(Math.round(4_000 / 48));
  });

  it('waits for eight weeks of history', () => {
    const { b, buy } = book();
    buy('2026-12-01', 1_000);
    expect(weekdayPattern(b.state, 'USD', today)).toBeNull();
  });
});

describe('regulars and records', () => {
  it('lists merchants visited twice or more, most visits first, ignoring case', () => {
    const { b, buy } = book();
    buy('2026-12-01', 500, 'Cafe'); buy('2026-12-02', 700, 'cafe'); buy('2026-12-03', 600, 'CAFE');
    buy('2026-12-04', 9_000, 'Market'); buy('2026-12-05', 1_000, 'Market');
    buy('2026-12-06', 50_000, 'Once');
    buy('2026-11-30', 500, 'Cafe');
    const r = regulars(b.state, 'USD', customPeriod('2026-12-01', today));
    expect(r.map((x) => [x.merchant, x.count, x.totalMinor, x.averageMinor])).toEqual([['Cafe', 3, 1_800, 600], ['Market', 2, 10_000, 5_000]]);
  });

  it('finds the biggest day, average day, no-spend days and largest purchase', () => {
    const { b, buy } = book();
    buy('2026-12-01', 1_000); buy('2026-12-01', 2_000, 'Big'); buy('2026-12-03', 1_500);
    const r = periodRecords(b.state, 'USD', customPeriod('2026-12-01', '2026-12-04'), '2026-12-05');
    expect(r.biggestDay).toEqual({ date: '2026-12-01', amountMinor: 3_000 });
    expect(r.averageDayMinor).toBe(1_125);
    expect(r.noSpendDays).toEqual(['2026-12-02', '2026-12-04']);
    expect(r.largest?.merchant).toBe('Big');
  });

  it('counts payment interest and fees as spending, excluding principal and keeping purchases separate', () => {
    const { b, accountId } = book();
    const card = b.account('Visa', 'credit_card', -50_000);
    b.transfer({ fromAccountId: accountId, toAccountId: card.id, amountMinor: 10_000, interestMinor: 500, feeMinor: 100, date: '2026-12-02' });
    const r = periodRecords(b.state, 'USD', customPeriod('2026-12-01', '2026-12-02'), today);
    expect(r.averageDayMinor).toBe(300);
    expect(r.biggestDay).toBeNull();
    expect(r.noSpendDays).toEqual(['2026-12-01', '2026-12-02']);
    expect(r.largest).toBeNull();
  });

  it('deducts a refund in the period it posts even for an earlier purchase', () => {
    const { b, accountId, buy } = book();
    const purchase = buy('2026-11-30', 800);
    buy('2026-12-01', 1_000);
    b.entry({ type: 'refund', accountId, categoryId: 'sys-shopping', amountMinor: 400, date: '2026-12-02', refundOfId: purchase.id });
    const r = periodRecords(b.state, 'USD', customPeriod('2026-12-01', '2026-12-02'), today);
    expect(r.averageDayMinor).toBe(300);
  });

  it('keeps purchase records when a larger refund posts on the same day', () => {
    const { b, accountId, buy } = book();
    const old = buy('2026-11-30', 2_000);
    buy('2026-12-01', 1_000);
    b.entry({ type: 'refund', accountId, categoryId: 'sys-shopping', amountMinor: 2_000, date: '2026-12-01', refundOfId: old.id });
    const r = periodRecords(b.state, 'USD', customPeriod('2026-12-01', '2026-12-02'), today);
    expect(r.averageDayMinor).toBe(-500);
    expect(r.biggestDay).toEqual({ date: '2026-12-01', amountMinor: 1_000 });
    expect(r.noSpendDays).toEqual(['2026-12-02']);
    expect(r.largest?.netMinor).toBe(1_000);
  });

  it('counts only finished days: today is not a no-spend day and does not lower the average', () => {
    const { b, buy } = book();
    buy('2026-12-01', 1_000); buy('2026-12-03', 2_000);
    const r = periodRecords(b.state, 'USD', customPeriod('2026-12-01', '2026-12-31'), '2026-12-04');
    expect(r.days).toBe(3);
    expect(r.noSpendDays).toEqual(['2026-12-02']);
    expect(r.averageDayMinor).toBe(1_000);
    buy('2026-12-04', 5_000, 'Today');
    const t = periodRecords(b.state, 'USD', customPeriod('2026-12-01', '2026-12-31'), '2026-12-04');
    expect(t.biggestDay).toEqual({ date: '2026-12-04', amountMinor: 5_000 });
    expect(t.largest?.merchant).toBe('Today');
    expect(t.averageDayMinor).toBe(1_000);
  });

  it('has no average before the first day of the period is over', () => {
    const { b, buy } = book();
    buy('2026-12-01', 1_000);
    const r = periodRecords(b.state, 'USD', customPeriod('2026-12-01', '2026-12-31'), '2026-12-01');
    expect(r).toMatchObject({ days: 0, averageDayMinor: null, noSpendDays: [] });
    expect(r.biggestDay?.amountMinor).toBe(1_000);
  });
});

describe('spendingPace', () => {
  it('compares this month so far with the same days of earlier months, so rent is not stretched', () => {
    const { b, buy } = book();
    for (const m of ['10', '11', '12']) { buy(`2026-${m}-02`, 100_000, 'Rent'); buy(`2026-${m}-10`, 10_000); }
    buy('2026-10-25', 30_000); buy('2026-11-25', 10_000);
    const p = spendingPace(b.state, 'USD', today, DEFAULT_PERIOD_PREFS);
    expect(p.soFarMinor).toBe(110_000);
    expect(p.typicalSoFarMinor).toBe(110_000);
    expect(p.averageMinor).toBe(130_000);
    expect(p.months).toHaveLength(12);
  });
});

describe('budget and goal totals', () => {
  const period = customPeriod('2026-12-01', '2026-12-31');
  const row = (categoryId: string | null, amountMinor: number, spentMinor: number): BudgetProgress => ({
    budget: { id: 'b' + categoryId, categoryId, period: 'monthly', currencyCode: 'USD' } as Budget,
    period, amountMinor, spentMinor, laterMinor: 0, remainingMinor: amountMinor - spentMinor, ratio: spentMinor / amountMinor, status: 'ok',
  });

  it('adds category budgets, or uses the all-spending one when there is one', () => {
    const t = budgetTotals([row('a', 40_000, 10_000), row('b', 10_000, 5_000)], 'USD', today)!;
    expect(t).toMatchObject({ amountMinor: 50_000, spentMinor: 15_000, remainingMinor: 35_000, daysLeft: 15, perDayMinor: 2_333, overall: false });
    expect(t.elapsedShare).toBeCloseTo(17 / 31); // through today
    expect(budgetTotals([row('a', 40_000, 10_000), row(null, 100_000, 60_000)], 'USD', today)).toMatchObject({ amountMinor: 100_000, overall: true });
    expect(budgetTotals([row('a', 1_000, 2_000)], 'USD', today)!.perDayMinor).toBeNull();
    expect(elapsedShare(period, '2026-11-01')).toBe(0);
    expect(elapsedShare(period, '2026-12-01')).toBeCloseTo(1 / 31);
    expect(elapsedShare(period, '2026-12-31')).toBe(1);
    expect(elapsedShare(period, '2027-01-05')).toBe(1);
  });

  it('reports spending outside every category budget', () => {
    const budgets = [{ id: 'x', categoryId: 'a', period: 'monthly', currencyCode: 'USD' }] as Budget[];
    expect(unbudgetedSpending(new Map([['a', 5_000], ['b', 3_000], ['c', -100]]), budgets, 'USD')).toEqual({ totalMinor: 3_000, categories: [{ categoryId: 'b', amountMinor: 3_000 }] });
    expect(unbudgetedSpending(new Map([['b', 3_000]]), [...budgets, { id: 'y', categoryId: null, period: 'monthly', currencyCode: 'USD' } as Budget], 'USD')).toBeNull();
  });

  it('sums money set aside across active goals in one currency', () => {
    const p = (id: string, saved: number, target: number, extra: Partial<Goal> = {}) =>
      ({ goal: { id, name: id, targetMinor: target, currencyCode: 'USD', isArchived: false, ...extra }, savedMinor: saved }) as GoalProgress;
    expect(goalTotals([p('a', 100, 1_000), p('b', 0, 500), p('c', 900, 900, { isArchived: true }), p('d', 50, 50, { currencyCode: 'EUR' })], 'USD'))
      .toEqual({ savedMinor: 100, targetMinor: 1_500, parts: [{ goalId: 'a', name: 'a', savedMinor: 100 }] });
  });
});
