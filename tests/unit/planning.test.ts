import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { averageRate, beforeYouBuy, purchaseSources, emergencyFund, isEssentialCategory, paymentCalendar, savingsBuckets, savingsRateHistory, sinkingFunds } from '@/domain/planning';
import type { SafeToSpendInput } from '@/domain/safeToSpend';
import type { Goal, GoalContribution, RecurringRule } from '@/domain/types';

const PREFS = DEFAULT_PERIOD_PREFS;
const TODAY = '2026-12-10';
let n = 0;
const goal = (o: Partial<Goal> = {}): Goal => ({ id: `g${++n}`, name: 'Trip', targetMinor: 120_000, currencyCode: 'USD', isArchived: false, createdAt: NOW, updatedAt: NOW, ...o });
const contrib = (goalId: string, amountMinor: number, date = '2026-12-02'): GoalContribution => ({ id: `c${++n}`, goalId, date, amountMinor, createdAt: NOW });
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: `r${++n}`, name: 'Rule', kind: 'expense', amountMinor: 10_000, frequency: 'monthly', startDate: '2026-12-20', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});

/** Three completed months (Sep–Nov): rent 100000 + groceries 40000 + dining 20000 each month. */
function history() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 500_000);
  const sav = b.account('Savings', 'savings', 900_000);
  for (const mo of ['2026-09', '2026-10', '2026-11']) {
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 400_000, date: `${mo}-01`, categoryId: 'sys-salary' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 100_000, date: `${mo}-02`, categoryId: 'sys-housing' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 40_000, date: `${mo}-05`, categoryId: 'sys-groceries' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 20_000, date: `${mo}-09`, categoryId: 'sys-dining' });
  }
  return { b, chk, sav };
}
const input = (b: Book, o: Partial<SafeToSpendInput> = {}): SafeToSpendInput => ({
  state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: PREFS, leadDays: 5, ...o,
});

describe('essential categories', () => {
  const cat = (id: string, o: object = {}) => ({ id, type: 'expense' as const, ...o });
  it('uses the user’s flag first, then the built-in default, and never for income', () => {
    expect(isEssentialCategory(cat('sys-groceries'))).toBe(true);
    expect(isEssentialCategory(cat('sys-dining'))).toBe(false);
    expect(isEssentialCategory(cat('sys-dining', { isEssential: true }))).toBe(true);
    expect(isEssentialCategory(cat('sys-groceries', { isEssential: false }))).toBe(false);
    expect(isEssentialCategory(cat('custom'))).toBe(false);
    expect(isEssentialCategory({ id: 'sys-salary', type: 'income', isEssential: true })).toBe(false);
  });
});

describe('emergency fund', () => {
  it('averages essential spending over completed months and ignores the current month', () => {
    const { b, chk } = history();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 999_999, date: '2026-12-03', categoryId: 'sys-housing' }); // this month: not in the average
    const f = emergencyFund(b.state, [], [], 'USD', TODAY, PREFS);
    expect(f.monthsOfHistory).toBe(3);
    expect(f.essentialMonthlyMinor).toBe(140_000);
    expect(f.savingsMinor).toBe(900_000);
    expect(f.monthsCovered).toBe(6.4); // 900000 / 140000 = 6.43 → floored to one decimal
    expect(f.targets.map((t) => [t.months, t.targetMinor, t.missingMinor, t.reached])).toEqual([[3, 420_000, 0, true], [6, 840_000, 0, true]]);
  });

  it('skips a month with only non-essential spending instead of averaging it in as zero', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 1_000_000);
    const exp = (amountMinor: number, date: string, categoryId: string) => b.entry({ type: 'expense', accountId: chk.id, amountMinor, date, categoryId });
    exp(140_000, '2026-09-05', 'sys-housing'); exp(20_000, '2026-09-10', 'sys-dining');
    exp(140_000, '2026-10-05', 'sys-housing'); exp(30_000, '2026-10-10', 'sys-dining');
    exp(50_000, '2026-11-10', 'sys-dining'); // November: dining only, no essentials recorded
    const f = emergencyFund(b.state, [], [], 'USD', TODAY, PREFS);
    expect(f.essentialMonthlyMinor).toBe(140_000); // not 93,333
    expect(f.monthsOfHistory).toBe(2);
    expect(f.targets.map((t) => t.targetMinor)).toEqual([420_000, 840_000]);
  });

  it('does not count savings already set aside for a goal, and reports what is missing', () => {
    const { b, sav } = history();
    const g = goal({ accountId: sav.id });
    const f = emergencyFund(b.state, [g], [contrib(g.id, 300_000)], 'USD', TODAY, PREFS);
    expect(f.savingsMinor).toBe(600_000);
    expect(f.targets[1]).toMatchObject({ targetMinor: 840_000, missingMinor: 240_000, reached: false });
  });

  it('honours a user flag on a category and gives null months with no history', () => {
    const { b } = history();
    b.state.categories.find((c) => c.id === 'sys-dining')!.isEssential = true;
    expect(emergencyFund(b.state, [], [], 'USD', TODAY, PREFS).essentialMonthlyMinor).toBe(160_000);
    const empty = new Book();
    empty.account('Savings', 'savings', 100_000);
    const f = emergencyFund(empty.state, [], [], 'USD', TODAY, PREFS);
    expect(f.monthsCovered).toBeNull();
    expect(f.targets.every((t) => !t.reached)).toBe(true);
  });

  it('keeps currencies apart', () => {
    const { b } = history();
    b.account('Euro savings', 'savings', 700_000, { currencyCode: 'EUR' });
    expect(emergencyFund(b.state, [], [], 'USD', TODAY, PREFS).savingsMinor).toBe(900_000);
  });
});

describe('sinking funds', () => {
  it('lists dated goals with the monthly amount and what is left to set aside this month', () => {
    const g = goal({ name: 'Insurance', targetMinor: 120_000, targetDate: '2027-06-10' }); // 6 months from Dec 10
    const r = sinkingFunds([g, goal({ name: 'Undated' }), goal({ targetDate: '2026-01-01' }), goal({ isArchived: true, targetDate: '2027-01-01' })], [contrib(g.id, 30_000, '2026-12-03'), contrib(g.id, 12_000, '2026-11-20')], 'USD', TODAY, PREFS);
    expect(r.funds).toHaveLength(1);
    const f = r.funds[0]!;
    expect(f.savedMinor).toBe(42_000);
    expect(f.perMonthMinor).toBe(13_000); // (120000-42000)/6
    expect(f.thisMonthMinor).toBe(30_000);
    expect(f.stillThisMonthMinor).toBe(0); // already set aside more than the month's share
    expect(r.totalPerMonthMinor).toBe(13_000);
  });

  it('never asks for more than what remains', () => {
    const g = goal({ targetMinor: 10_000, targetDate: '2026-12-31' });
    const r = sinkingFunds([g], [contrib(g.id, 9_000, '2026-11-01')], 'USD', TODAY, PREFS);
    expect(r.funds[0]!.stillThisMonthMinor).toBe(1_000);
  });

  it('leaves out reached goals', () => {
    const g = goal({ targetMinor: 5_000, targetDate: '2027-01-01' });
    expect(sinkingFunds([g], [contrib(g.id, 5_000)], 'USD', TODAY, PREFS).funds).toEqual([]);
  });
});

describe('savings rate history', () => {
  it('gives the share of income kept, skips empty months before the data starts, and flags the current month', () => {
    const { b } = history();
    const pts = savingsRateHistory(b.state, 'USD', TODAY, PREFS, 12);
    expect(pts[0]!.period.start).toBe('2026-09-01'); // opening balances aren't activity, so empty months before the first entry are skipped
    const sep = pts.find((p) => p.period.start === '2026-09-01')!;
    expect(sep).toMatchObject({ incomeMinor: 400_000, spendingMinor: 160_000, keptMinor: 240_000, rate: 0.6, partial: false });
    expect(pts.at(-1)).toMatchObject({ partial: true, rate: null }); // December: nothing recorded yet, no income
    expect(averageRate(pts)).toBeCloseTo(0.6);
  });

  it('shows a negative rate when spending beats income and never divides by zero income', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 0);
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 100_000, date: '2026-11-01', categoryId: 'sys-salary' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 150_000, date: '2026-11-02', categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 5_000, date: '2026-10-02', categoryId: 'sys-dining' });
    const pts = savingsRateHistory(b.state, 'USD', TODAY, PREFS, 3);
    expect(pts.find((p) => p.period.start === '2026-11-01')!.rate).toBe(-0.5);
    expect(pts.find((p) => p.period.start === '2026-10-01')!.rate).toBeNull();
    expect(averageRate(pts)).toBe(-0.5);
  });
});

describe('payment calendar', () => {
  it('groups bills by day, totals money out and in, and flags overdue ones', () => {
    const { b, chk } = history();
    const rules = [
      rule({ accountId: chk.id, name: 'Phone', amountMinor: 6_000, startDate: '2026-12-15' }),
      rule({ accountId: chk.id, name: 'Gym', amountMinor: 3_000, startDate: '2026-12-15' }),
      rule({ accountId: chk.id, name: 'Paycheck', kind: 'income', amountMinor: 250_000, startDate: '2026-12-31' }),
      rule({ accountId: chk.id, name: 'Old bill', amountMinor: 1_000, startDate: '2026-12-08', endDate: '2026-12-08' }),
      rule({ accountId: chk.id, name: 'Paused', amountMinor: 99_000, startDate: '2026-12-16', isPaused: true }),
    ];
    const r = paymentCalendar(input(b, { recurring: rules }), 30);
    expect(r.days.map((d) => d.date)).toEqual(['2026-12-08', '2026-12-15', '2026-12-31']);
    expect(r.days[0]!.items[0]).toMatchObject({ label: 'Old bill', overdue: true });
    expect(r.days.find((d) => d.date === '2026-12-15')).toMatchObject({ outMinor: 9_000 });
    expect(r.inMinor).toBe(250_000);
    expect(r.outMinor).toBe(1_000 + 9_000); // the paused rule is left out, and the Jan 15 repeats fall past 30 days
  });

  it('counts an unknown amount separately instead of as zero', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000);
    b.account('Visa', 'credit_card', 0, { debt: { aprBp: 2400, minimumPaymentMinor: null, paymentDueDay: 20 } });
    b.entry({ type: 'expense', accountId: b.state.accounts[1]!.id, amountMinor: 50_000, date: '2026-12-01', categoryId: 'sys-shopping' });
    const r = paymentCalendar(input(b), 30);
    expect(r.days).toHaveLength(1);
    expect(r.days[0]!.items[0]).toMatchObject({ label: 'Visa (minimum)', amountMinor: null, estimated: true, date: '2026-12-20' });
    expect(r.unknownCount).toBe(1);
    expect(r.outMinor).toBe(0); // unknown is not counted as zero owed, it is reported as unknown
  });
});

describe('before you buy', () => {
  it('reduces safe-to-spend when paid from checking, with a tight band under a quarter', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000);
    const ok = beforeYouBuy(input(b), 40_000, 'spendable', null);
    expect(ok).toMatchObject({ beforeMinor: 100_000, afterMinor: 60_000, verdict: 'comfortable' });
    expect(beforeYouBuy(input(b), 80_000, 'spendable', null).verdict).toBe('tight');
    expect(beforeYouBuy(input(b), 75_000, 'spendable', null).verdict).toBe('comfortable'); // exactly a quarter left
    const over = beforeYouBuy(input(b), 100_001, 'spendable', null);
    expect(over).toMatchObject({ verdict: 'over', afterMinor: -1 });
  });

  it('never changes the books or the inputs', () => {
    const { b } = history();
    const before = JSON.stringify(b.state);
    beforeYouBuy(input(b), 50_000, 'savings', emergencyFund(b.state, [], [], 'USD', TODAY, PREFS));
    expect(JSON.stringify(b.state)).toBe(before);
  });

  it('from savings, reports the emergency-fund months before and after and leaves safe-to-spend alone', () => {
    const { b } = history();
    const fund = emergencyFund(b.state, [], [], 'USD', TODAY, PREFS);
    const r = beforeYouBuy(input(b), 280_000, 'savings', fund);
    expect(r.monthsBefore).toBe(6.4);
    expect(r.monthsAfter).toBe(4.4); // 620000 / 140000 = 4.43
    expect(r.afterMinor).toBe(r.beforeMinor);
    expect(r.verdict).toBe('comfortable'); // 620000 still above the 3-month target of 420000
    expect(beforeYouBuy(input(b), 600_000, 'savings', fund).verdict).toBe('tight');
    expect(beforeYouBuy(input(b), 900_001, 'savings', fund).verdict).toBe('over');
  });

  it('on a card, leaves checking alone today and warns that it is paid later', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000);
    const r = beforeYouBuy(input(b), 30_000, 'card', null);
    expect(r.afterMinor).toBe(r.beforeMinor);
    expect(r.verdict).toBe('comfortable');
    expect(r.notes.join(' ')).toMatch(/when you pay the card/);
    expect(beforeYouBuy(input(b), 130_000, 'card', null).verdict).toBe('over');
  });
});

describe('savings buckets', () => {
  it('shows what is set aside per account and what is left, including an over-allocation', () => {
    const b = new Book();
    const sav = b.account('Savings', 'savings', 100_000);
    b.account('Checking', 'checking', 50_000);
    const g1 = goal({ name: 'Trip', accountId: sav.id }), g2 = goal({ name: 'Car', accountId: sav.id }), g3 = goal({ name: 'No account' });
    const r = savingsBuckets(b.state, [g1, g2, g3], [contrib(g1.id, 60_000), contrib(g2.id, 30_000), contrib(g3.id, 7_000)], 'USD');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ balanceMinor: 100_000, allocatedMinor: 90_000, freeMinor: 10_000 });
    expect(r[0]!.buckets.map((x) => x.goal.name)).toEqual(['Trip', 'Car']);
    const over = savingsBuckets(b.state, [g1], [contrib(g1.id, 130_000)], 'USD');
    expect(over[0]!.freeMinor).toBe(-30_000);
  });
});

describe('savings rate summary', () => {
  it('weights by income: a small-income month cannot drag the overall rate like it drags the plain average', async () => {
    const { savingsRateSummary } = await import('@/domain/planning');
    const b = new Book();
    const chk = b.account('Checking', 'checking', 0);
    // Oct: income 1,000, spend 900 (10% kept). Nov: income 10,000, spend 2,000 (80% kept).
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 100_000, date: '2026-10-01', categoryId: 'sys-salary' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 90_000, date: '2026-10-02', categoryId: 'sys-dining' });
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 1_000_000, date: '2026-11-01', categoryId: 'sys-salary' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 200_000, date: '2026-11-02', categoryId: 'sys-dining' });
    const sum = savingsRateSummary(savingsRateHistory(b.state, 'USD', TODAY, PREFS, 3));
    expect(sum).toMatchObject({ months: 2, incomeMinor: 1_100_000, keptMinor: 810_000, monthsWithoutIncome: 0 });
    expect(sum.weightedRate).toBeCloseTo(810_000 / 1_100_000);
    expect(sum.averageOfMonthlyRates).toBeCloseTo(0.45);
  });

  it('leaves out the running month, handles no income at all, and counts spending in a month with no income', async () => {
    const { savingsRateSummary } = await import('@/domain/planning');
    const b = new Book();
    const chk = b.account('Checking', 'checking', 0);
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 5_000, date: '2026-11-02', categoryId: 'sys-dining' });
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 100_000, date: '2026-12-02', categoryId: 'sys-salary' }); // December is still running
    const none = savingsRateSummary(savingsRateHistory(b.state, 'USD', TODAY, PREFS, 3));
    expect(none).toMatchObject({ months: 1, weightedRate: null, averageOfMonthlyRates: null, monthsWithoutIncome: 1, keptMinor: -5_000 });
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 100_000, date: '2026-10-02', categoryId: 'sys-salary' });
    const some = savingsRateSummary(savingsRateHistory(b.state, 'USD', TODAY, PREFS, 3));
    expect(some.weightedRate).toBeCloseTo(95_000 / 100_000);
    expect(some.averageOfMonthlyRates).toBe(1);
  });
});

it('keeps a minimum on the calendar when a recurring transfer starts outside the window', () => {
  const b = new Book();
  const bank = b.account('Checking', 'checking', 100_000);
  const card = b.account('Visa', 'credit_card', -50_000);
  b.statement({ accountId: card.id, statementDate: '2026-11-30', dueDate: TODAY, statementBalanceMinor: 50_000, minimumPaymentMinor: 2_500 });
  const recurring = [rule({ kind: 'transfer', accountId: bank.id, toAccountId: card.id, startDate: '2027-02-01' })];
  expect(paymentCalendar(input(b, { recurring }), 30).outMinor).toBe(2_500);
});

describe('Before you buy funding choices', () => {
  it('keeps the chosen wallet separate from checking and excludes unavailable accounts', () => {
    const b = new Book();
    b.account('Bank', 'checking', 100_000);
    const wallet = b.account('Wallet', 'cash', 1000);
    b.account('Old', 'checking', 0, { isArchived: true });
    b.account('Rupees', 'cash', 0, { currencyCode: 'INR' });
    b.account('Later', 'cash', 0, { openingDate: '2027-01-01' });
    b.account('Investments', 'investment');
    b.entry({ type: 'expense', accountId: wallet.id, amountMinor: 300, date: TODAY, categoryId: 'sys-dining', status: 'pending' });
    b.entry({ type: 'income', accountId: wallet.id, amountMinor: 900, date: TODAY, categoryId: 'sys-salary', status: 'pending' });
    const sources = purchaseSources(input(b));
    expect(sources.map(s => s.available)).toEqual([100_000, 700]);
    expect(beforeYouBuy(input(b), 701, 'spendable', null, sources[1]!.available).verdict).toBe('over');
  });

  it('uses the current credit limit, leaves unknown limits unknown and protects goal reserves', () => {
    const b = new Book();
    b.account('Visa', 'credit_card', -5000, { debt: { creditLimits: [
      { effectiveDate: TODAY, limitMinor: 10000 }, { effectiveDate: '2027-01-01', limitMinor: 50000 },
    ] } });
    b.account('Unknown', 'credit_card');
    const savings = b.account('Savings', 'savings', 20000);
    const g = goal({ accountId: savings.id });
    const options = purchaseSources(input(b, { goals: [g], contributions: [contrib(g.id, 1000)] }));
    expect(options.map(s => s.available)).toEqual([5000, null, 19000]);
  });
});
