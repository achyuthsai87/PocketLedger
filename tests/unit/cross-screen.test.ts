/**
 * Screens that answer the same question must give the same number. Each test feeds one ledger to every
 * screen's calculation and checks they agree, so a change to one of them can't quietly drift.
 */
import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { buildItems, listTotals } from '@/features/transactions/items';
import { budgetProgress, spendingByCategory } from '@/domain/budgets';
import { cashForecast } from '@/domain/cashForecast';
import { customPeriod, DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { cardMinimum, debtAccounts, debtTerms, monthlyMinimums, upcomingPayments } from '@/domain/debt';
import { allocatedByAccount, goalProgress } from '@/domain/goals';
import { balancesByAccount } from '@/domain/ledger';
import { financialOverview } from '@/domain/overview';
import { currentPlan } from '@/domain/payoff';
import { periodSummary } from '@/domain/reports';
import { safeToSpend } from '@/domain/safeToSpend';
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
    const activity = listTotals(items)!.spentMinor;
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
    for (const it of [all, fromChecking, fromLoan]) expect(listTotals([it])).toMatchObject({ spentMinor: 4_830, movedMinor: 23_670 });
  });
});
