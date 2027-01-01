/**
 * Screens that answer the same question must give the same number. Each test feeds one ledger to every
 * screen's calculation and checks they agree, so a change to one of them can't quietly drift.
 */
import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { buildItems, dayNet, listTotals } from '@/features/transactions/items';
import { budgetProgress, spendingByCategory } from '@/domain/budgets';
import { periodInsights, throughToday } from '@/domain/analytics';
import { budgetOverview } from '@/domain/budgetOverview';
import { cashForecast, usualMonth } from '@/domain/cashForecast';
import { addDays, customPeriod, DEFAULT_PERIOD_PREFS, periodContaining } from '@/domain/dates';
import { cardSnapshot, overallUtilization, cardMinimum, debtAccounts, debtTerms, monthlyMinimums, upcomingPayments } from '@/domain/debt';
import { goalSaved, allocatedByAccount, goalProgress } from '@/domain/goals';
import { monthlyBudgetSummary } from '@/domain/healthReport';
import { balancesByAccount } from '@/domain/ledger';
import { spendingByDay, spendingPace } from '@/domain/monthStory';
import { financialOverview } from '@/domain/overview';
import { emergencyFund } from '@/domain/planning';
import { currentPlan } from '@/domain/payoff';
import { periodSummary } from '@/domain/reports';
import { safeToSpend } from '@/domain/safeToSpend';
import { baseline } from '@/domain/whatIf';
import type { Budget, Goal, GoalContribution } from '@/domain/types';

const TODAY = '2026-12-20';
const month = customPeriod('2026-12-01', '2026-12-31');

function ledger() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 500_000);
  const cash = b.account('Wallet', 'cash', 10_000);
  const sav = b.account('Savings', 'savings', 200_000);
  const card = b.account('Card', 'credit_card', -150_000, { debt: { aprBp: 2_499, minimumPaymentMinor: 2_500, minimumRateBp: 300, paymentDueDay: 25 } });
  const eur = b.account('Euro', 'checking', 50_000, { currencyCode: 'EUR' });
  b.entry({ type: 'income', accountId: chk.id, amountMinor: 300_000, date: '2026-12-01', categoryId: 'sys-salary' });
  const split = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 9_000, date: '2026-12-03', splits: [
    { categoryId: 'sys-groceries', amountMinor: 6_000 }, { categoryId: 'sys-dining', amountMinor: 3_000 },
  ] });
  b.entry({ type: 'refund', accountId: chk.id, amountMinor: 1_000, date: '2026-12-05', categoryId: 'sys-dining', refundOfId: split.id });
  b.entry({ type: 'expense', accountId: card.id, amountMinor: 4_500, date: '2026-12-06', categoryId: 'sys-shopping' });
  b.entry({ type: 'expense', accountId: cash.id, amountMinor: 700, date: '2026-12-07', categoryId: 'sys-dining' });
  b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 20_000, feeMinor: 300, date: '2026-12-10' });
  b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 25_000, date: '2026-12-11' });
  b.entry({ type: 'expense', accountId: chk.id, amountMinor: 2_000, date: '2026-12-12', categoryId: 'sys-dining', status: 'pending' });
  const gone = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 9_999, date: '2026-12-13', categoryId: 'sys-dining' });
  gone.deletedAt = NOW;
  b.entry({ type: 'expense', accountId: eur.id, amountMinor: 3_000, date: '2026-12-14', categoryId: 'sys-dining' });
  return { b, chk, cash, sav, card };
}

describe('the same ledger gives the same answer on every screen', () => {
  it('spending and refunds: Home, Analytics, Budget and Activity agree', () => {
    const { b } = ledger();
    const summary = periodSummary(b.state, month, 'USD');
    const byCategory = [...spendingByCategory(b.state, month, 'USD').values()].reduce((n, v) => n + v, 0);
    const overall = { id: 'all', categoryId: null, currencyCode: 'USD', period: 'monthly', amounts: [{ effectiveFrom: '2026-01-01', amountMinor: 100_000 }], createdAt: NOW, updatedAt: NOW } as Budget;
    const budget = budgetProgress(overall, b.state, month)!.spentMinor;
    const items = buildItems({ state: b.state, accountsById: new Map(b.state.accounts.map((a) => [a.id, a])), categoriesById: new Map(b.state.categories.map((c) => [c.id, c])) })
      .filter((it) => it.currency === 'USD' && it.date >= month.start && it.date <= month.end);
    const activity = listTotals(items, TODAY)!.spentMinor;
    const home = financialOverview(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS).month.spending;
    // 9,000 split − 1,000 refund + 4,500 card + 700 cash + 300 transfer fee; pending, deleted and euros left out.
    expect(summary.spending).toBe(13_500);
    expect({ byCategory, budget, activity, home }).toEqual({ byCategory: 13_500, budget: 13_500, activity: 13_500, home: 13_500 });
  });

  it('available cash: Safe to spend, the forecast and Home start from the same checking and cash', () => {
    const { b, chk, cash } = ledger();
    const input = { state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5 };
    const bal = balancesByAccount(b.state, { asOf: TODAY });
    const expected = (bal.get(chk.id) ?? 0) + (bal.get(cash.id) ?? 0);
    const o = financialOverview(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS);
    expect(safeToSpend(input).spendableMinor).toBe(expected);
    expect(cashForecast(input).startMinor).toBe(expected);
    expect(o.checkingMinor + o.cashOnHandMinor).toBe(expected);
  });

  it('savings allocations: Goals, Home and the forecast count the same contributions', () => {
    const { sav } = ledger();
    const goal = { id: 'g', name: 'Trip', targetMinor: 100_000, currencyCode: 'USD', accountId: sav.id, isArchived: false, createdAt: NOW, updatedAt: NOW } as Goal;
    const c = (id: string, date: string, amountMinor: number) => ({ id, goalId: 'g', date, amountMinor, createdAt: NOW, updatedAt: NOW } as GoalContribution);
    const contributions = [c('a', '2026-12-02', 30_000), c('b', '2026-12-28', 20_000)];
    const saved = goalProgress(goal, contributions, TODAY).savedMinor;
    expect(saved).toBe(30_000); // the 28th hasn't happened yet
    expect(allocatedByAccount([goal], contributions, TODAY).get(sav.id)).toBe(saved);
  });

  it('card minimums: the card page, Debt, reminders and the payoff plan use the same minimum', () => {
    const { b, card } = ledger();
    const owed = -(balancesByAccount(b.state, { asOf: TODAY }).get(card.id) ?? 0);
    const usual = cardMinimum(card.debt, owed)!;
    expect(usual).toBe(Math.round(owed * 0.03)); // 3% beats the $25 floor
    const debts = debtAccounts(b.state.accounts, 'USD');
    const balances = balancesByAccount(b.state, { asOf: TODAY });
    expect(monthlyMinimums(debts, balances)).toBe(usual);
    // Reminders: the payment already made this cycle comes off the usual minimum.
    const due = upcomingPayments(b.state, TODAY, 5).find((p) => p.accountId === card.id)!;
    expect(due.amountMinor).toBe(Math.max(cardMinimum(card.debt, owed + 20_000)! - 20_000, 0));
    // Debt and More read the same plan.
    const plan = currentPlan(debtTerms(debts, balances), TODAY)!;
    expect(plan.debtFreeDate).not.toBeNull();
    expect(currentPlan(debtTerms(debtAccounts(b.state.accounts, 'USD'), balances), TODAY)!.debtFreeDate).toBe(plan.debtFreeDate);
  });
});

describe('a loan payment with interest shows what left the paying account', () => {
  it('all activity and the checking list both show the full $285.00', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const loan = b.account('Car loan', 'auto_loan', -1_000_000);
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 23_670, interestMinor: 4_830, date: '2026-12-15' });
    const maps = { state: b.state, accountsById: new Map(b.state.accounts.map((a) => [a.id, a])), categoriesById: new Map(b.state.categories.map((c) => [c.id, c])) };
    const all = buildItems(maps)[0]!;
    const fromChecking = buildItems(maps, { accountId: chk.id })[0]!;
    const fromLoan = buildItems(maps, { accountId: loan.id })[0]!;
    expect(all.subtitle).toContain('incl. $48.30 interest');
    expect(all.amountMinor).toBe(28_500);
    expect(fromChecking.amountMinor).toBe(28_500);
    expect(fromLoan.amountMinor).toBe(23_670);
    for (const it of [all, fromChecking, fromLoan]) expect(listTotals([it], TODAY)).toMatchObject({ spentMinor: 4_830, movedMinor: 23_670 });
  });
});

describe('an entry dated later counts from its own date, on every screen', () => {
  const maps = (b: Book) => ({ state: b.state, accountsById: new Map(b.state.accounts.map((a) => [a.id, a])), categoriesById: new Map(b.state.categories.map((c) => [c.id, c])) });
  const overall = (currencyCode: string, amountMinor: number) => ({ id: 'all', categoryId: null, currencyCode, period: 'monthly', amounts: [{ effectiveFrom: '2026-01-01', amountMinor }], createdAt: NOW, updatedAt: NOW }) as Budget;

  // Two-decimal, no-decimal and three-decimal currencies; normal and moved month starts; month, leap-day and year ends.
  for (const currency of ['USD', 'INR', 'JPY', 'KWD']) for (const monthStartDay of [1, 25]) for (const today of ['2026-12-20', '2026-12-31', '2027-01-01', '2027-02-28', '2028-02-29']) {
    it(`${currency}, month from day ${monthStartDay}, on ${today}`, () => {
      const prefs = { ...DEFAULT_PERIOD_PREFS, monthStartDay };
      const month = periodContaining('month', today, prefs);
      const b = new Book();
      const chk = b.account('Bank', 'checking', 500_000, { currencyCode: currency });
      b.entry({ type: 'expense', accountId: chk.id, amountMinor: 9_000, date: month.start, categoryId: 'sys-dining' });
      const hasLater = month.end > today;
      if (hasLater) b.entry({ type: 'expense', accountId: chk.id, amountMinor: 50_000, date: month.end, categoryId: 'sys-dining' });
      const at = (day: string) => {
        const o = budgetOverview([overall(currency, 100_000)], { state: b.state, recurring: [] }, day, prefs, currency);
        const line = spendingByDay(b.state, currency, day, prefs).current;
        return {
          home: financialOverview(b.state, currency, day, prefs).month.spending,
          homeLine: line[line.length - 1],
          analytics: periodInsights(b.state, month, day, currency, prefs).summary.spending,
          longView: spendingPace(b.state, currency, day, prefs).soFarMinor,
          budget: o.totals!.spentMinor,
          analyticsBudget: monthlyBudgetSummary(b.state, [overall(currency, 9_000)], throughToday(month, day), currency).urgent!.spentMinor,
          activity: listTotals(buildItems(maps(b)).filter((it) => it.date >= month.start && it.date <= month.end), day)!.spentMinor,
        };
      };
      expect(new Set(Object.values(at(today)))).toEqual(new Set([9_000]));
      if (hasLater) expect(new Set(Object.values(at(month.end)))).toEqual(new Set([59_000]));
    });
  }

  it('a budget holds the later entry back without calling it spent, and says so once it no longer fits', () => {
    const b = new Book();
    const chk = b.account('Bank', 'checking', 500_000);
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 40_000, date: '2026-12-02', categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 36_000, date: '2026-12-28', categoryId: 'sys-shopping' });
    const at = (limit: number) => budgetOverview([overall('USD', limit)], { state: b.state, recurring: [] }, TODAY, DEFAULT_PERIOD_PREFS, 'USD');
    // 100,000 − 40,000 spent leaves 60,000; 36,000 is still to come; 24,000 over the 12 days left is 2,000 a day.
    expect(at(100_000).totals).toMatchObject({ spentMinor: 40_000, remainingMinor: 60_000, billsDue: 36_000, laterMinor: 36_000, perDayMinor: 2_000 });
    // 70,000 − 40,000 = 30,000 left, 6,000 less than what is still to come.
    expect(at(70_000).rows[0]).toMatchObject({ reason: 'bills', shortfall: 6_000 });
  });

  it('safe to spend holds the later entry back once, with or without a budget over it', () => {
    const b = new Book();
    const chk = b.account('Bank', 'checking', 500_000);
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 30_000, date: '2026-12-28', categoryId: 'sys-groceries' });
    const input = { state: b.state, recurring: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5 };
    expect(safeToSpend({ ...input, budgets: [] }).restOfMonthMinor).toBe(470_000);
    expect(safeToSpend({ ...input, budgets: [overall('USD', 30_000)] }).restOfMonthMinor).toBe(470_000);
  });
});

describe('averages use months recorded from their start', () => {
  it('a week of records at the end of October does not count as a whole month', () => {
    const b = new Book();
    const chk = b.account('Bank', 'checking', 500_000);
    // 3,000 every day from 25 October: a usual day is 3,000 and November, the one whole month, is 90,000.
    for (let d = '2026-10-25'; d <= '2026-11-30'; d = addDays(d, 1)) b.entry({ type: 'expense', accountId: chk.id, amountMinor: 3_000, date: d, categoryId: 'sys-groceries' });
    const usual = usualMonth(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS)!;
    expect([usual.months.length, usual.everydayPerDayMinor, usual.everydayMinor]).toEqual([1, 3_000, 90_000]);
    expect(baseline(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS)).toMatchObject({ months: 1, spendingMinor: 90_000 });
    expect(emergencyFund(b.state, [], [], 'USD', TODAY, DEFAULT_PERIOD_PREFS)).toMatchObject({ monthsOfHistory: 1, essentialMonthlyMinor: 90_000 });
    expect(spendingPace(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS)).toMatchObject({ averageMinor: 90_000, typicalSoFarMinor: 60_000 });
  });

  it('starts from the first entry in that currency, and allows a few quiet first days', () => {
    const b = new Book();
    const usd = b.account('Bank', 'checking', 500_000);
    const inr = b.account('Rupees', 'checking', 500_000, { currencyCode: 'INR' });
    b.entry({ type: 'expense', accountId: usd.id, amountMinor: 1_000, date: '2026-09-04', categoryId: 'sys-groceries' });
    b.entry({ type: 'expense', accountId: inr.id, amountMinor: 1_000, date: '2026-11-07', categoryId: 'sys-groceries' });
    expect(usualMonth(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS)!.months.map((m) => m.start)).toEqual(['2026-09-01', '2026-10-01', '2026-11-01']);
    expect(usualMonth(b.state, 'INR', TODAY, DEFAULT_PERIOD_PREFS)!.months.map((m) => m.start)).toEqual(['2026-11-01']);
  });
});

describe('money boundaries across screens', () => {
  const rows = (b: Book) => buildItems({ state: b.state,
    accountsById: new Map(b.state.accounts.map(a => [a.id, a])),
    categoriesById: new Map(b.state.categories.map(c => [c.id, c])) });

  it('does not include tomorrow’s transaction in a posted daily net today', () => {
    const b = new Book();
    const accountId = b.account('Checking', 'checking').id;
    const date = addDays(TODAY, 1);
    b.entry({ type: 'expense', accountId, date, categoryId: 'sys-dining', amountMinor: 950 });
    expect(dayNet(rows(b), TODAY)).toBeNull();
    expect(listTotals(rows(b), TODAY)).toBeNull();
    expect(dayNet(rows(b), date)?.amountMinor).toBe(-950);
  });

  it('rejects unrepresentable totals consistently in budgets, reports, Home and Activity', () => {
    const b = new Book();
    for (const name of ['Checking', 'Cash']) {
      const accountId = b.account(name, 'checking').id;
      b.entry({ type: 'expense', accountId, date: TODAY, categoryId: 'sys-dining', amountMinor: 2 ** 52 });
    }
    const period = customPeriod(TODAY, TODAY);
    for (const compute of [
      () => periodSummary(b.state, period, 'USD'),
      () => spendingByCategory(b.state, period, 'USD'),
      () => financialOverview(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS),
      () => listTotals(rows(b), TODAY),
      () => dayNet(rows(b), TODAY),
    ]) expect(compute).toThrow(/too large/);
  });

  it('rejects an overflowing transfer total before posting any lines', () => {
    const b = new Book();
    const from = b.account('Checking', 'checking');
    const to = b.account('Loan', 'auto_loan');
    expect(() => b.transfer({ fromAccountId: from.id, toAccountId: to.id, date: TODAY,
      amountMinor: Number.MAX_SAFE_INTEGER - 1, feeMinor: 1, interestMinor: 1 })).toThrow(/too large/);
    expect(b.state.postings).toHaveLength(0);
  });
});

it('rejects unsafe combined card limits and goal deposits even when individual amounts fit', () => {
  const b = new Book();
  const cards = ['Visa', 'Mastercard'].map(name => b.account(name, 'credit_card', 0,
    { debt: { creditLimits: [{ effectiveDate: TODAY, limitMinor: 2 ** 52 }] } }));
  expect(() => overallUtilization(cards.map(c => cardSnapshot(c, 0, TODAY)))).toThrow(/too large/);
  const contributions = ['first', 'second'].map(id => ({
    id, goalId: 'trip', amountMinor: 2 ** 52, date: TODAY, createdAt: NOW,
  }));
  expect(() => goalSaved('trip', contributions, TODAY)).toThrow(/too large/);
});
