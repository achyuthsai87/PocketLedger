import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { safeToSpend, type SafeToSpendInput } from '@/domain/safeToSpend';
import { financialOverview } from '@/domain/overview';
import { budgetPeriod, budgetProgress, projectBudget } from '@/domain/budgets';
import { describeInsight, spendingInsights } from '@/domain/spendingInsights';
import { priorities } from '@/domain/priorities';
import { DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import type { Budget, Goal, GoalContribution, RecurringRule } from '@/domain/types';

const PREFS = DEFAULT_PERIOD_PREFS;
const TODAY = '2026-12-10'; // month: Dec 1 – Dec 31, 22 days left counting today

let n = 0;
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: `r${++n}`, name: 'Rule', kind: 'expense', amountMinor: 10_000, frequency: 'monthly', startDate: '2026-12-20', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});
const budget = (categoryId: string | null, amountMinor: number, o: Partial<Budget> = {}): Budget => ({
  id: `b${++n}`, categoryId, currencyCode: 'USD', period: 'monthly', amounts: [{ effectiveFrom: '2026-01-01', amountMinor }], createdAt: NOW, updatedAt: NOW, ...o,
});
const goal = (o: Partial<Goal> = {}): Goal => ({ id: `g${++n}`, name: 'Trip', targetMinor: 100_000, currencyCode: 'USD', isArchived: false, createdAt: NOW, updatedAt: NOW, ...o });
const contrib = (goalId: string, amountMinor: number, date = '2026-12-02'): GoalContribution => ({ id: `c${++n}`, goalId, date, amountMinor, createdAt: NOW });

function setup() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 300_000);
  const sav = b.account('Savings', 'savings', 500_000);
  const card = b.account('Visa', 'credit_card', 0, { debt: { aprBp: 2400, minimumPaymentMinor: 3_500, paymentDueDay: 15 } });
  return { b, chk, sav, card };
}
const run = (b: Book, o: Partial<SafeToSpendInput> = {}) => safeToSpend({
  state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: PREFS, leadDays: 5, ...o,
});
const line = (r: ReturnType<typeof run>, key: string) => r.lines.find((l) => l.key === key)?.amountMinor ?? 0;

describe('safe to spend', () => {
  it('starts from checking and cash only; savings are not spendable', () => {
    const { b } = setup();
    const r = run(b);
    expect(r.spendableMinor).toBe(300_000);
    expect(r.restOfMonthMinor).toBe(300_000);
    expect(r.status).toBe('ok');
  });

  it('reports "none" with an explanation when there is no checking or cash in the currency', () => {
    const b = new Book();
    b.account('Savings', 'savings', 100_000);
    const r = run(b);
    expect(r.status).toBe('none');
    expect(r.limitations[0]).toMatch(/no checking or cash account in USD/);
  });

  it('holds back pending money going out, but never counts pending money coming in', () => {
    const { b, chk } = setup();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 4_000, date: '2026-12-09', categoryId: 'sys-dining', status: 'pending' });
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 90_000, date: '2026-12-09', categoryId: 'sys-salary', status: 'pending' });
    const r = run(b);
    expect(r.spendableMinor).toBe(300_000); // pending isn't cleared money
    expect(line(r, 'pending')).toBe(4_000);
    expect(r.pendingInMinor).toBe(90_000);
    expect(r.restOfMonthMinor).toBe(296_000);
    expect(r.limitations.join(' ')).toMatch(/Pending money coming in isn’t counted/);
  });

  it('holds back goal money kept in a spendable account, not in savings', () => {
    const { b, chk, sav } = setup();
    const g1 = goal({ accountId: chk.id }), g2 = goal({ accountId: sav.id }), g3 = goal();
    const r = run(b, { goals: [g1, g2, g3], contributions: [contrib(g1.id, 20_000), contrib(g2.id, 80_000), contrib(g3.id, 5_000)] });
    expect(line(r, 'goals')).toBe(20_000);
    expect(r.limitations.join(' ')).toMatch(/A goal isn’t tied to an account/);
  });

  it('reserves a card payment due this month once, and a recurring transfer to that card does not reserve it again', () => {
    const { b, chk, card } = setup();
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 60_000, date: '2026-11-20', categoryId: 'sys-groceries' });
    b.statement({ accountId: card.id, periodStart: '2026-11-01', periodEnd: '2026-11-30', closingDate: '2026-11-30', dueDate: '2026-12-18', statementBalanceMinor: 60_000, minimumPaymentMinor: 3_500 } as never);
    const payRule = rule({ accountId: chk.id, toAccountId: card.id, kind: 'transfer', amountMinor: 60_000, name: 'Pay Visa', startDate: '2026-12-18' });
    const r = run(b, { recurring: [payRule] });
    expect(line(r, 'payments')).toBe(3_500);       // the minimum still owed, held back once
    expect(r.lines.some((l) => l.key === 'savings')).toBe(false);
    expect(r.commitments.filter((c) => c.kind === 'card')).toHaveLength(1);
    expect(r.restOfMonthMinor).toBe(300_000 - 3_500);
  });

  it('counts a recurring card payment when no payment is recorded for that card', () => {
    const { b, chk, card } = setup();
    const r = run(b, { recurring: [rule({ accountId: chk.id, toAccountId: card.id, kind: 'transfer', amountMinor: 20_000, name: 'Pay Visa', startDate: '2026-12-20' })] });
    // the card has a usual due day (15th) so an estimated minimum exists: reserved once, the rule isn't added on top
    expect(r.lines.find((l) => l.key === 'payments')?.items).toHaveLength(1);
    void card;
  });

  it('bills on a spendable account are reserved; bills on a card, other months and paused rules are not', () => {
    const { b, chk, card } = setup();
    const r = run(b, { recurring: [
      rule({ accountId: chk.id, name: 'Rent', amountMinor: 120_000, startDate: '2026-12-15' }),
      rule({ accountId: chk.id, name: 'Next month', amountMinor: 50_000, startDate: '2027-01-05' }),
      rule({ accountId: chk.id, name: 'Paused', amountMinor: 9_000, isPaused: true, startDate: '2026-12-15' }),
      rule({ accountId: card.id, name: 'Netflix', amountMinor: 1_500, startDate: '2026-12-15' }),
    ] });
    expect(line(r, 'bills')).toBe(120_000);
    expect(r.commitments.map((c) => c.label)).toEqual(expect.arrayContaining(['Rent']));
    expect(r.commitments.map((c) => c.label)).not.toContain('Netflix');
  });

  it('an overdue bill still counts, and is flagged overdue', () => {
    const { b, chk } = setup();
    const r = run(b, { recurring: [rule({ accountId: chk.id, name: 'Phone', amountMinor: 6_000, startDate: '2026-12-05' })] });
    expect(line(r, 'bills')).toBe(6_000);
    expect(r.commitments[0]).toMatchObject({ label: 'Phone', overdue: true });
  });

  it('a handled (confirmed or skipped) occurrence is not reserved again', () => {
    const { b, chk } = setup();
    const r = run(b, { recurring: [rule({ accountId: chk.id, name: 'Rent', amountMinor: 120_000, startDate: '2026-12-15', handled: [{ date: '2026-12-15', outcome: 'posted' }] })] });
    expect(line(r, 'bills')).toBe(0);
  });

  it('planned savings reserve money; a transfer between two spendable accounts reserves nothing; expected income is never counted', () => {
    const { b, chk, sav } = setup();
    const wallet = b.account('Wallet', 'cash', 10_000);
    const r = run(b, { recurring: [
      rule({ accountId: chk.id, toAccountId: sav.id, kind: 'transfer', amountMinor: 25_000, name: 'Save', startDate: '2026-12-12' }),
      rule({ accountId: chk.id, toAccountId: wallet.id, kind: 'transfer', amountMinor: 5_000, name: 'Cash', startDate: '2026-12-12' }),
      rule({ accountId: chk.id, kind: 'income', amountMinor: 400_000, name: 'Pay', startDate: '2026-12-28' }),
    ] });
    expect(r.spendableMinor).toBe(310_000);
    expect(line(r, 'savings')).toBe(25_000);
    expect(r.expectedIncomeMinor).toBe(400_000);
    expect(r.restOfMonthMinor).toBe(285_000); // income is not added
  });

  it('budget room is reserved net of bills already counted in the same category, so nothing is deducted twice', () => {
    const { b, chk } = setup();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 20_000, date: '2026-12-03', categoryId: 'sys-groceries' });
    const r = run(b, {
      budgets: [budget('sys-groceries', 60_000), budget('sys-housing', 150_000)],
      recurring: [rule({ accountId: chk.id, name: 'Rent', categoryId: 'sys-housing', amountMinor: 120_000, startDate: '2026-12-15' })],
    });
    expect(line(r, 'bills')).toBe(120_000);
    expect(line(r, 'budgets')).toBe(40_000 + 30_000); // groceries 60k-20k spent, housing 150k-0 minus the 120k rent already held
    expect(r.restOfMonthMinor).toBe(300_000 - 20_000 - 120_000 - 70_000);
  });

  it('with only an all-spending budget it is used once, net of the bills; with category budgets it is ignored', () => {
    const { b, chk } = setup();
    const rent = rule({ accountId: chk.id, name: 'Rent', amountMinor: 120_000, startDate: '2026-12-15' });
    const only = run(b, { budgets: [budget(null, 200_000)], recurring: [rent] });
    expect(line(only, 'budgets')).toBe(80_000);
    const both = run(b, { budgets: [budget(null, 200_000), budget('sys-groceries', 30_000)], recurring: [rent] });
    expect(line(both, 'budgets')).toBe(30_000);
    expect(both.limitations.join(' ')).toMatch(/all spending.*category budgets already cover it/);
  });

  it('holds back only essential budgets; room in extras budgets is shown but left free', () => {
    const { b } = setup();
    const r = run(b, { budgets: [budget('sys-groceries', 50_000), budget('sys-dining', 40_000), budget('sys-shopping', 25_000)] });
    expect(line(r, 'budgets')).toBe(50_000); // groceries is essential
    expect(r.discretionaryBudgetMinor).toBe(65_000);
    expect(r.restOfMonthMinor).toBe(300_000 - 50_000);
    expect(r.cautiousRestMinor).toBe(300_000 - 50_000 - 65_000); // the old, stricter figure
  });

  it('honours the category flag over the built-in default, both ways', () => {
    const { b } = setup();
    b.state.categories = b.state.categories.map((c) => c.id === 'sys-dining' ? { ...c, isEssential: true } : c.id === 'sys-groceries' ? { ...c, isEssential: false } : c);
    const r = run(b, { budgets: [budget('sys-groceries', 50_000), budget('sys-dining', 40_000)] });
    expect(line(r, 'budgets')).toBe(40_000);
    expect(r.discretionaryBudgetMinor).toBe(50_000);
  });

  it('includes a running custom-date budget, scaled to the share of it that falls in this month', () => {
    const { b } = setup();
    // 2026-12-10 to 2027-01-30 is 52 days left, 22 of them in December: 100,000 x 22/52, rounded down.
    const r = run(b, { budgets: [budget('sys-groceries', 100_000, { period: 'custom', startDate: '2026-12-01', endDate: '2027-01-30' })] });
    expect(line(r, 'budgets')).toBe(Math.floor((100_000 * 22) / 52));
    expect(r.limitations.join(' ')).not.toMatch(/custom dates/);
    // One that ends this month counts in full; one that hasn't started or has ended doesn't count.
    const ends = run(b, { budgets: [budget('sys-groceries', 100_000, { period: 'custom', startDate: '2026-12-01', endDate: '2026-12-20' }), budget('sys-groceries', 90_000, { period: 'custom', startDate: '2027-01-01', endDate: '2027-01-31' })] });
    expect(line(ends, 'budgets')).toBe(100_000);
  });

  it('a custom-date essential budget does not reserve a recurring bill that is already held back', () => {
    const { b, chk } = setup();
    const rent = rule({ accountId: chk.id, name: 'Rent', categoryId: 'sys-housing', amountMinor: 120_000, startDate: '2026-12-15' });
    // Runs past this month: 52 days left, 22 in December. 400,000 left, minus the 120,000 rent, then December's 22/52 share.
    const long = run(b, { recurring: [rent], budgets: [budget('sys-housing', 400_000, { period: 'custom', startDate: '2026-12-01', endDate: '2027-01-30' })] });
    expect(line(long, 'bills')).toBe(120_000);
    expect(line(long, 'budgets')).toBe(Math.floor((280_000 * 22) / 52));
    // Ends this month: no proration, bill subtracted once.
    const short = run(b, { recurring: [rent], budgets: [budget('sys-housing', 400_000, { period: 'custom', startDate: '2026-12-01', endDate: '2026-12-31' })] });
    expect(line(short, 'budgets')).toBe(280_000);
    // A bill outside the budget's dates, or in another category, is not subtracted.
    const outside = run(b, { recurring: [rent], budgets: [budget('sys-housing', 400_000, { period: 'custom', startDate: '2026-12-01', endDate: '2026-12-14' })] });
    expect(line(outside, 'budgets')).toBe(400_000);
    const other = run(b, { recurring: [rule({ accountId: chk.id, name: 'Phone', categoryId: 'sys-utilities', amountMinor: 6_000, startDate: '2026-12-15' })], budgets: [budget('sys-housing', 400_000, { period: 'custom', startDate: '2026-12-01', endDate: '2026-12-31' })] });
    expect(line(other, 'budgets')).toBe(400_000);
  });

  it('shows a shortfall instead of a misleading positive amount', () => {
    const { b, chk } = setup();
    const r = run(b, { recurring: [rule({ accountId: chk.id, name: 'Rent', amountMinor: 350_000, startDate: '2026-12-15' })] });
    expect(r.status).toBe('short');
    expect(r.restOfMonthMinor).toBe(-50_000);
    expect(r.shortfallMinor).toBe(50_000);
    expect(r.perDayMinor).toBe(0);
  });

  it('gives an even per-day pace over the days left, today included', () => {
    const { b } = setup();
    const r = run(b);
    expect(r.daysLeft).toBe(22);
    expect(r.perDayMinor).toBe(Math.floor(300_000 / 22));
  });

  it('keeps currencies apart', () => {
    const { b } = setup();
    b.account('Euro bank', 'checking', 80_000, { currencyCode: 'EUR' });
    const usd = run(b), eur = run(b, { currency: 'EUR' });
    expect(usd.spendableMinor).toBe(300_000);
    expect(eur.spendableMinor).toBe(80_000);
    expect(usd.limitations.join(' ')).toMatch(/EUR is calculated separately and never converted/);
  });

  it('explains a card payment that has no amount, and a card balance with nothing recorded to pay', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000);
    const card = b.account('Plain card', 'credit_card', -40_000, { debt: { paymentDueDay: 20 } });
    const r = run(b);
    expect(r.limitations.join(' ')).toMatch(/Plain card has a payment due .* but no amount is known/);
    const c2 = new Book();
    c2.account('Checking', 'checking', 100_000);
    c2.account('Card', 'credit_card', -50_000);
    expect(run(c2).limitations.join(' ')).toMatch(/Card has a balance owed, but no payment due/);
    void card;
  });

  it('a card with nothing owed holds nothing back, and an estimated minimum never exceeds what is owed', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000);
    b.account('Paid off', 'credit_card', 0, { debt: { minimumPaymentMinor: 3_500, paymentDueDay: 20 } });
    b.account('Small balance', 'credit_card', -2_000, { debt: { minimumPaymentMinor: 3_500, paymentDueDay: 21 } });
    const r = run(b);
    expect(line(r, 'payments')).toBe(2_000);
    expect(r.commitments).toHaveLength(1);
  });

  it('never changes the books it reads', () => {
    const { b, chk } = setup();
    const before = JSON.stringify(b.state);
    run(b, { recurring: [rule({ accountId: chk.id })], budgets: [budget('sys-dining', 10_000)] });
    expect(JSON.stringify(b.state)).toBe(before);
  });
});

describe('financial overview', () => {
  it('separates checking, savings and cash, treats cards as debt, and ignores transfers and card payments in income and spending', () => {
    const { b, chk, sav, card } = setup();
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 400_000, date: '2026-12-01', categoryId: 'sys-salary' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 50_000, date: '2026-12-02', categoryId: 'sys-groceries' });
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 50_000, date: '2026-12-05' });
    b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 100_000, date: '2026-12-06' });
    const o = financialOverview(b.state, 'USD', TODAY, PREFS);
    expect(o.checkingMinor).toBe(300_000 + 400_000 - 50_000 - 100_000);
    expect(o.savingsMinor).toBe(600_000);
    expect(o.creditCardDebtMinor).toBe(0);
    expect(o.netWorthMinor).toBe(o.checkingMinor + o.savingsMinor);
    expect(o.month.income).toBe(400_000);
    expect(o.month.spending).toBe(50_000); // the card payment is not a second expense
    expect(o.savedMinor).toBe(350_000);
  });

  it('compares the month so far with the same days of last month, not the whole month', () => {
    const { b, chk } = setup();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 10_000, date: '2026-11-03', categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 90_000, date: '2026-11-25', categoryId: 'sys-dining' });
    const o = financialOverview(b.state, 'USD', TODAY, PREFS);
    expect(o.elapsedDays).toBe(10);
    expect(o.lastMonthSameDays.spending).toBe(10_000);
  });

  it('keeps other currencies out and shows debt as positive amounts owed', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000);
    b.account('Card', 'credit_card', -30_000);
    b.account('Euro', 'checking', 500_000, { currencyCode: 'EUR' });
    const o = financialOverview(b.state, 'USD', TODAY, PREFS);
    expect(o.creditCardDebtMinor).toBe(30_000);
    expect(o.netWorthMinor).toBe(70_000);
  });
});

describe('budget projection', () => {
  const progress = (spent: number, today: string, amount = 30_000) => {
    const { b, chk } = setup();
    const bud = budget('sys-dining', amount);
    if (spent) b.entry({ type: 'expense', accountId: chk.id, amountMinor: spent, date: '2026-12-01', categoryId: 'sys-dining' });
    return { p: budgetProgress(bud, b.state, budgetPeriod(bud, today, PREFS))!, today };
  };
  it('projects a straight line to month end and says whether it will exceed the budget', () => {
    const { p, today } = progress(22_000, '2026-12-10');
    expect(projectBudget(p, today)).toEqual({ projectedMinor: 68_200, willExceed: true, exceedByMinor: 38_200 });
    const ok = progress(5_000, '2026-12-10');
    expect(projectBudget(ok.p, ok.today)).toMatchObject({ projectedMinor: 15_500, willExceed: false, exceedByMinor: 0 });
  });
  it('refuses to guess in the first days, with nothing spent, or outside the period', () => {
    const early = progress(8_000, '2026-12-02');
    expect(projectBudget(early.p, early.today)).toBeNull();
    const none = progress(0, '2026-12-10');
    expect(projectBudget(none.p, none.today)).toBeNull();
    const done = progress(8_000, '2026-12-10');
    expect(projectBudget(done.p, '2027-01-02')).toBeNull();
  });
});

describe('spending insights', () => {
  function history() {
    const { b, chk } = setup();
    const spend = (amount: number, date: string, cat: string, merchant?: string) => b.entry({ type: 'expense', accountId: chk.id, amountMinor: amount, date, categoryId: cat, merchant });
    // Last month, first 10 days: dining 10,000; groceries 20,000. After day 10: lots more (must not be compared).
    spend(10_000, '2026-11-04', 'sys-dining'); spend(20_000, '2026-11-06', 'sys-groceries'); spend(200_000, '2026-11-25', 'sys-dining');
    // This month so far: dining 25,000 (+150%), groceries 19,000 (-5%, too small to mention)
    spend(25_000, '2026-12-05', 'sys-dining'); spend(19_000, '2026-12-06', 'sys-groceries');
    return { b, chk, spend };
  }
  const ctx = { money: (n: number) => `$${(n / 100).toFixed(2)}`, categoryName: (id: string) => ({ 'sys-dining': 'Dining', 'sys-groceries': 'Groceries' } as Record<string, string>)[id] ?? id };

  it('compares with the same days of last month and ignores small changes', () => {
    const { b } = history();
    const r = spendingInsights(b.state, [], TODAY, 'USD', PREFS);
    const inc = r.insights.filter((i) => i.kind === 'increase');
    expect(inc).toHaveLength(1);
    expect(inc[0]).toMatchObject({ categoryId: 'sys-dining', currentMinor: 25_000, previousMinor: 10_000, change: 1.5 });
    expect(describeInsight(inc[0]!, ctx)).toBe('You’ve spent 150% more on Dining than in the same days last month ($250.00 vs $100.00).');
    expect(r.insights.some((i) => i.categoryId === 'sys-groceries')).toBe(false);
  });

  it('makes no month comparison in the first week', () => {
    const { b } = history();
    const r = spendingInsights(b.state, [], '2026-12-05', 'USD', PREFS);
    expect(r.tooEarly).toBe(true);
    expect(r.insights.filter((i) => i.kind === 'increase' || i.kind === 'decrease')).toEqual([]);
  });

  it('reports a decrease, and a three-month fall using complete months only', () => {
    const { b, spend } = history();
    spend(80_000, '2026-08-10', 'sys-transport'); spend(60_000, '2026-09-10', 'sys-transport'); spend(40_000, '2026-10-10', 'sys-transport'); spend(20_000, '2026-11-10', 'sys-transport');
    const r = spendingInsights(b.state, [], TODAY, 'USD', PREFS);
    const s = r.insights.find((i) => i.kind === 'streak_down');
    expect(s).toMatchObject({ categoryId: 'sys-transport', months: 3, previousMinor: 80_000, currentMinor: 20_000 });
    expect(r.insights.find((i) => i.kind === 'decrease' && i.categoryId === 'sys-transport')).toBeTruthy(); // 20,000 last month → 0 this month
  });

  it('flags one large purchase and repeated small purchases at one place, as pointers to look at', () => {
    const { b, spend } = history();
    spend(120_000, '2026-12-08', 'sys-shopping', 'Gadget Store');
    for (let d = 1; d <= 6; d++) spend(450, `2026-12-0${d}`, 'sys-dining', 'Corner Cafe');
    const r = spendingInsights(b.state, [], TODAY, 'USD', PREFS);
    expect(r.insights.find((i) => i.kind === 'large_expense')).toMatchObject({ merchant: 'Gadget Store', currentMinor: 120_000 });
    expect(r.insights.find((i) => i.kind === 'small_repeats')).toMatchObject({ merchant: 'Corner Cafe', count: 6, currentMinor: 2_700 });
  });

  it('does not flag a fully refunded large purchase as a large expense', () => {
    const { b, chk } = history();
    const purchase = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-12-08', categoryId: 'sys-shopping', merchant: 'Gadget Store' });
    b.entry({ type: 'refund', accountId: chk.id, amountMinor: 120_000, date: '2026-12-09', categoryId: 'sys-shopping', refundOfId: purchase.id });
    const r = spendingInsights(b.state, [], TODAY, 'USD', PREFS);
    expect(r.insights.some((i) => i.kind === 'large_expense' && i.entryId === purchase.id)).toBe(false);
  });

  it('nets partial same-month refunds from large purchases', () => {
    const { b, chk } = history();
    const purchase = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-12-08', categoryId: 'sys-shopping', merchant: 'Gadget Store' });
    b.entry({ type: 'refund', accountId: chk.id, amountMinor: 20_000, date: '2026-12-09', categoryId: 'sys-shopping', refundOfId: purchase.id });
    const r = spendingInsights(b.state, [], TODAY, 'USD', PREFS);
    expect(r.insights.find((i) => i.kind === 'large_expense')).toMatchObject({ entryId: purchase.id, currentMinor: 100_000 });
  });

  it('does not rewrite a purchase insight for a refund in a later month', () => {
    const { b, chk } = setup();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 20_000, date: '2026-11-02', categoryId: 'sys-groceries' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 20_000, date: '2026-11-03', categoryId: 'sys-groceries' });
    const purchase = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-11-04', categoryId: 'sys-shopping', merchant: 'Gadget Store' });
    b.entry({ type: 'refund', accountId: chk.id, amountMinor: 120_000, date: '2026-12-02', categoryId: 'sys-shopping', refundOfId: purchase.id });
    const r = spendingInsights(b.state, [], '2026-11-10', 'USD', PREFS);
    expect(r.insights.find((i) => i.kind === 'large_expense')).toMatchObject({ entryId: purchase.id, currentMinor: 120_000 });
  });

  it('nets refunds across calendar months within a configured reporting month', () => {
    const { b, chk } = setup();
    const purchase = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-11-28', categoryId: 'sys-shopping' });
    for (const date of ['2026-11-26', '2026-11-27', '2026-11-29']) b.entry({ type: 'expense', accountId: chk.id, amountMinor: 10_000, date, categoryId: 'sys-groceries' });
    b.entry({ type: 'refund', accountId: chk.id, amountMinor: 120_000, date: '2026-12-02', categoryId: 'sys-shopping', refundOfId: purchase.id });
    const r = spendingInsights(b.state, [], TODAY, 'USD', { ...PREFS, monthStartDay: 25 });
    expect(r.insights.some((i) => i.kind === 'large_expense' && i.entryId === purchase.id)).toBe(false);
  });

  it('excludes fully refunded purchases from repeated small purchase counts', () => {
    const { b, chk, spend } = history();
    for (let d = 1; d <= 5; d++) {
      const p = spend(450, `2026-12-0${d}`, 'sys-dining', 'Corner Cafe');
      if (d === 5) b.entry({ type: 'refund', accountId: chk.id, amountMinor: 450, date: '2026-12-06', categoryId: 'sys-dining', refundOfId: p.id });
    }
    expect(spendingInsights(b.state, [], TODAY, 'USD', PREFS).insights.some((i) => i.kind === 'small_repeats' && i.merchant === 'Corner Cafe')).toBe(false);
  });

  it('flags a category over budget three complete months in a row', () => {
    const { b, spend } = history();
    for (const m of ['09', '10', '11']) spend(40_000, `2026-${m}-10`, 'sys-entertainment');
    const bud = budget('sys-entertainment', 30_000);
    const r = spendingInsights(b.state, [bud], TODAY, 'USD', PREFS);
    expect(r.insights.find((i) => i.kind === 'over_budget_streak')).toMatchObject({ categoryId: 'sys-entertainment', months: 3 });
  });

  it('does not mix currencies', () => {
    const { b } = history();
    expect(spendingInsights(b.state, [], TODAY, 'EUR', PREFS).insights).toEqual([]);
  });
});

describe('priorities', () => {
  const base = (b: Book, extra: Partial<Parameters<typeof priorities>[0]> = {}, rules: RecurringRule[] = []) => {
    const safe = run(b, { recurring: rules });
    return priorities({ today: TODAY, currency: 'USD', safe, budgets: [], goals: [], contributedThisMonth: new Map(), insights: [], leadDays: 5, money: (n) => `$${n / 100}`, categoryName: (id) => id, ...extra });
  };
  it('puts overdue before short before due soon before budgets, and caps the list', () => {
    const { b, chk } = setup();
    const rules = [
      rule({ accountId: chk.id, name: 'Phone', amountMinor: 6_000, startDate: '2026-12-05' }),            // overdue
      rule({ accountId: chk.id, name: 'Gym', amountMinor: 3_000, startDate: '2026-12-12' }),              // due in 2 days
      rule({ accountId: chk.id, name: 'Rent', amountMinor: 400_000, startDate: '2026-12-28' }),           // makes you short
    ];
    const bud = budget('sys-dining', 10_000);
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 12_000, date: '2026-12-04', categoryId: 'sys-dining' });
    const p = budgetProgress(bud, b.state, budgetPeriod(bud, TODAY, PREFS))!;
    const out = base(b, { budgets: [{ ...p, name: 'Dining' }] }, rules);
    expect(out.map((x) => x.kind)).toEqual(['overdue', 'short', 'due_soon', 'budget_over']);
    expect(out[0]!.title).toBe('Phone is overdue');
    const capped = base(b, { budgets: [{ ...p, name: 'Dining' }], limit: 2 }, rules);
    expect(capped).toHaveLength(2);
  });
  it('shows nothing when nothing needs attention', () => {
    const { b } = setup();
    expect(base(b)).toEqual([]);
  });
  it('flags a goal that is behind this month’s share, and a budget on pace to be exceeded', () => {
    const { b, chk } = setup();
    const g = goal({ targetMinor: 120_000, targetDate: '2027-06-10', accountId: chk.id });
    const gp = { goal: g, savedMinor: 0, remainingMinor: 120_000, ratio: 0, reached: false, overdue: false, daysLeft: 182, perMonthMinor: 20_000 };
    const bud = budget('sys-dining', 30_000);
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 22_000, date: '2026-12-02', categoryId: 'sys-dining' });
    const p = budgetProgress(bud, b.state, budgetPeriod(bud, TODAY, PREFS))!;
    const out = base(b, { goals: [gp], budgets: [{ ...p, name: 'Dining' }] });
    expect(out.map((x) => x.kind)).toEqual(['budget_projected', 'goal_behind']);
    const done = base(b, { goals: [gp], contributedThisMonth: new Map([[g.id, 20_000]]) });
    expect(done.some((x) => x.kind === 'goal_behind')).toBe(false);
  });
});
