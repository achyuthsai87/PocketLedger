import { budgetOverview } from '@/domain/budgetOverview';
import { dueOccurrences, nextOccurrence, upcomingOccurrences } from '@/domain/recurring';
import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { safeToSpend, type SafeToSpendInput } from '@/domain/safeToSpend';
import { financialOverview } from '@/domain/overview';
import { budgetPeriod, budgetProgress, projectBudget, budgetRows, budgetBillsDue, budgetTotals, dailyBudget } from '@/domain/budgets';
import { describeInsight, spendingInsights } from '@/domain/spendingInsights';
import { priorities } from '@/domain/priorities';
import { addDays, DEFAULT_PERIOD_PREFS } from '@/domain/dates';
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

  it('holds back both a recurring bill and a matching pending entry until you say they are the same', () => {
    const { b, chk } = setup();
    const rent = rule({ accountId: chk.id, name: 'Rent', amountMinor: 120_000, categoryId: 'sys-housing', startDate: '2026-12-15' });
    expect(line(run(b, { recurring: [rent] }), 'bills')).toBe(120_000);
    const paid = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 118_000, date: '2026-12-13', categoryId: 'sys-housing', status: 'pending' });
    // Not answered: both held back, and it says why.
    let r = run(b, { recurring: [rent] });
    expect(line(r, 'bills')).toBe(120_000);
    expect(line(r, 'pending')).toBe(118_000);
    expect(r.limitations.join(' ')).toMatch(/Rent may already be recorded/);
    // No: still both, no longer asked.
    r = run(b, { recurring: [{ ...rent, notMatched: [paid.id] }] });
    expect(line(r, 'bills')).toBe(120_000);
    expect(r.limitations.join(' ')).not.toMatch(/Rent may already be recorded/);
    // Yes: linked, held back once as the pending entry.
    r = run(b, { recurring: [{ ...rent, handled: [{ date: '2026-12-15', outcome: 'posted', entryId: paid.id }] }] });
    expect(line(r, 'bills')).toBe(0);
    expect(line(r, 'pending')).toBe(118_000);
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
    expect(line(r, 'payments')).toBe(60_000); // the full plan includes the minimum
    expect(r.lines.some((l) => l.key === 'savings')).toBe(false);
    expect(r.commitments.filter((c) => c.kind === 'card')).toHaveLength(1);
    expect(r.restOfMonthMinor).toBe(300_000 - 60_000);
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

  it('counts balances through today; an entry dated later counts from its own date', () => {
    const { b, chk } = setup();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-12-20', categoryId: 'sys-housing' });
    expect(financialOverview(b.state, 'USD', TODAY, PREFS).checkingMinor).toBe(300_000);
    expect(financialOverview(b.state, 'USD', '2026-12-20', PREFS).checkingMinor).toBe(180_000);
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
  const MONTH = '2026-12';
  /** A dining budget of `amount`, with purchases on the given days, read on `today`. */
  const progress = (spends: [string, number][], today: string, amount = 30_000, rules: RecurringRule[] = [], cat = 'sys-dining') => {
    const { b, chk } = setup();
    const bud = budget(cat, amount);
    for (const [d, a] of spends) b.entry({ type: 'expense', accountId: chk.id, amountMinor: a, date: `${MONTH}-${d}`, categoryId: cat });
    const p = budgetProgress(bud, b.state, budgetPeriod(bud, today, PREFS))!;
    return { p, today, b, chk, ctx: { state: b.state, recurring: rules } };
  };
  it('carries everyday spending at its own pace to month end', () => {
    const a = progress([['01', 5_500], ['03', 5_500], ['06', 5_500], ['09', 5_500]], '2026-12-10');
    expect(projectBudget(a.p, a.today, a.ctx)).toMatchObject({ projectedMinor: 68_200, willExceed: true, exceedByMinor: 38_200, parts: { billsMinor: 0, oneOffMinor: 0, everydaySoFarMinor: 22_000, everydayProjectedMinor: 68_200 } });
    const ok = progress([['02', 2_500], ['08', 2_500]], '2026-12-10');
    expect(projectBudget(ok.p, ok.today, ok.ctx)).toMatchObject({ projectedMinor: 15_500, willExceed: false, exceedByMinor: 0 });
  });
  it('does not stretch a one-off purchase across the month', () => {
    // 22,000 in one go against a 30,000 budget: it is spent, not a daily rate.
    const a = progress([['02', 22_000]], '2026-12-10');
    expect(projectBudget(a.p, a.today, a.ctx)).toMatchObject({ projectedMinor: 22_000, willExceed: false, parts: { oneOffMinor: 22_000, everydayProjectedMinor: 0 } });
  });
  it('rent paid on the 5th of a $2,000 budget projects $800, not $4,960', () => {
    const { b, chk } = setup();
    const bud = budget(null, 200_000);
    const r = rule({ accountId: chk.id, name: 'Rent', categoryId: 'sys-housing', amountMinor: 80_000, startDate: '2026-12-05' });
    const e = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 80_000, date: '2026-12-05', categoryId: 'sys-housing' });
    r.handled = [{ date: '2026-12-05', outcome: 'posted', entryId: e.id }];
    const p = budgetProgress(bud, b.state, budgetPeriod(bud, '2026-12-05', PREFS))!;
    expect(p.remainingMinor).toBe(120_000);
    const pr = projectBudget(p, '2026-12-05', { state: b.state, recurring: [r] })!;
    expect(pr.projectedMinor).toBe(80_000);
    expect(pr.willExceed).toBe(false);
    // Typed in by hand instead of confirmed from Recurring: still large enough to be a one-off.
    const manual = projectBudget(p, '2026-12-05', { state: b.state, recurring: [] })!;
    expect(manual.projectedMinor).toBe(80_000);
  });
  it('adds a bill that is still due once, and rent plus a daily pace add up correctly', () => {
    const { b, chk } = setup();
    const bud = budget(null, 200_000);
    const rent = rule({ accountId: chk.id, name: 'Rent', categoryId: 'sys-housing', amountMinor: 80_000, startDate: '2026-12-05' });
    const e = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 80_000, date: '2026-12-05', categoryId: 'sys-housing' });
    rent.handled = [{ date: '2026-12-05', outcome: 'posted', entryId: e.id }];
    const phone = rule({ accountId: chk.id, name: 'Phone', categoryId: 'sys-utilities', amountMinor: 6_000, startDate: '2026-12-20' }); // due later, not yet confirmed
    const skipped = rule({ accountId: chk.id, name: 'Gym', categoryId: 'sys-fitness', amountMinor: 4_000, startDate: '2026-12-08', handled: [{ date: '2026-12-08', outcome: 'skipped' }] });
    const paused = rule({ accountId: chk.id, name: 'Old', categoryId: 'sys-utilities', amountMinor: 9_000, startDate: '2026-12-22', isPaused: true });
    const lastMonth = rule({ accountId: chk.id, name: 'Next month', categoryId: 'sys-utilities', amountMinor: 7_000, startDate: '2027-01-02' });
    for (const [d, a] of [['02', 1_000], ['04', 2_000], ['07', 2_000]] as const) b.entry({ type: 'expense', accountId: chk.id, amountMinor: a, date: `2026-12-${d}`, categoryId: 'sys-dining' });
    const p = budgetProgress(bud, b.state, budgetPeriod(bud, '2026-12-10', PREFS))!;
    const pr = projectBudget(p, '2026-12-10', { state: b.state, recurring: [rent, phone, skipped, paused, lastMonth] })!;
    expect(pr.parts).toEqual({ billsMinor: 86_000, oneOffMinor: 0, everydaySoFarMinor: 5_000, everydayProjectedMinor: 15_500 });
    expect(pr.projectedMinor).toBe(86_000 + 15_500);
  });
  it('only counts bills in the budget’s own category, and refunds reduce everyday spending', () => {
    const a = progress([['02', 4_000], ['04', 4_000]], '2026-12-10', 30_000, [], 'sys-dining');
    const { b, chk } = a;
    const other = rule({ accountId: chk.id, name: 'Phone', categoryId: 'sys-utilities', amountMinor: 6_000, startDate: '2026-12-20' });
    expect(projectBudget(a.p, a.today, { state: b.state, recurring: [other] })!.parts.billsMinor).toBe(0);
    const dining = rule({ accountId: chk.id, name: 'Meal kit', categoryId: 'sys-dining', amountMinor: 6_000, startDate: '2026-12-20' });
    expect(projectBudget(a.p, a.today, { state: b.state, recurring: [dining] })!.parts.billsMinor).toBe(6_000);
  });
  it('refuses to guess in the first days, with nothing spent, or outside the period', () => {
    const early = progress([['01', 8_000]], '2026-12-02', 100_000);
    expect(projectBudget(early.p, early.today, early.ctx)).toBeNull();
    const none = progress([], '2026-12-10');
    expect(projectBudget(none.p, none.today, none.ctx)).toBeNull();
    const done = progress([['01', 8_000]], '2026-12-10', 100_000);
    expect(projectBudget(done.p, '2027-01-02', done.ctx)).toBeNull();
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
    return priorities({ today: TODAY, currency: 'USD', safe, budgets: [], goals: [], contributedThisMonth: new Map(), insights: [], leadDays: 5, money: (n) => `$${n / 100}`, categoryName: (id) => id, projection: { state: b.state, recurring: rules }, ...extra });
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
    for (const d of ['02', '03', '05', '07']) b.entry({ type: 'expense', accountId: chk.id, amountMinor: 5_500, date: `2026-12-${d}`, categoryId: 'sys-dining' });
    const p = budgetProgress(bud, b.state, budgetPeriod(bud, TODAY, PREFS))!;
    const out = base(b, { goals: [gp], budgets: [{ ...p, name: 'Dining' }] });
    expect(out.map((x) => x.kind)).toEqual(['budget_projected', 'goal_behind']);
    const done = base(b, { goals: [gp], contributedThisMonth: new Map([[g.id, 20_000]]) });
    expect(done.some((x) => x.kind === 'goal_behind')).toBe(false);
  });
});

describe('card minimum reservations', () => {
  function fixture(minimumPaymentMinor = 3_500) {
    const { b, chk, card } = setup();
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 60_000, date: '2026-11-20', categoryId: 'sys-groceries' });
    const statement = b.statement({ accountId: card.id, statementDate: '2026-11-30', dueDate: TODAY, statementBalanceMinor: 60_000, minimumPaymentMinor });
    const payment = { fromAccountId: chk.id, toAccountId: card.id, date: TODAY, statementId: statement.id };
    return { b, payment };
  }

  it('reserves the unpaid minimum through the due day, never the optional remainder', () => {
    const { b, payment } = fixture();
    b.transfer({ ...payment, amountMinor: 1_000 });
    expect(line(run(b), 'payments')).toBe(2_500);
    b.transfer({ ...payment, amountMinor: 2_500 });
    expect(run(b).restOfMonthMinor).toBe(296_500);
    // The remaining 565.00 is listed so it can be paid in full, but nothing more is held back.
    expect(line(run(b), 'payments')).toBe(0);
    expect(run(b).commitments).toEqual([expect.objectContaining({ amountMinor: 56_500, optional: true, note: 'Pay in full to avoid interest' })]);
    expect(line(run(fixture(0).b), 'payments')).toBe(0);
  });

  it('still reserves a separately planned transfer when no minimum remains', () => {
    const { b, payment } = fixture(0);
    const recurring = [rule({ kind: 'transfer', accountId: payment.fromAccountId, toAccountId: payment.toAccountId })];
    expect(line(run(b, { recurring }), 'payments')).toBe(10_000);
  });

  it('offsets principal only, and an unlinked pending payment to the card covers its next payment too', () => {
    const { b, payment } = fixture();
    b.transfer({ ...payment, amountMinor: 1_000, feeMinor: 150, status: 'pending' });
    b.transfer({ ...payment, statementId: null, amountMinor: 700, status: 'pending' });
    expect(line(run(b), 'pending')).toBe(1_850);
    // Once it posts it pays the statement, so it isn't held back a second time.
    expect(line(run(b), 'payments')).toBe(1_800);
  });

  it('reserves pending linked cash once without clearing the reminder', () => {
    const { b, payment } = fixture();
    b.transfer({ ...payment, amountMinor: 1_000, status: 'pending' });
    const r = run(b);
    expect(line(r, 'pending')).toBe(1_000);
    expect(line(r, 'payments')).toBe(2_500);
    expect(r.commitments[0]?.amountMinor).toBe(3_500);
    b.transfer({ ...payment, amountMinor: 4_000, status: 'pending' });
    expect(run(b).restOfMonthMinor).toBe(295_000);
  });
});

describe('Safe to Spend cash and deadlines', () => {
  it('ignores future paychecks and reserves only outflows through the reporting cutoff', () => {
    const { b, chk } = setup();
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 150_000, date: '2026-12-12', categoryId: 'sys-salary' });
    for (const date of ['2026-12-14', '2026-12-15']) {
      b.entry({ type: 'expense', accountId: chk.id, amountMinor: 5_000, date, categoryId: 'sys-dining' });
    }
    // The month ends Dec 14, but the cutoff is always at least two weeks ahead.
    const cutoff = addDays(TODAY, 14);
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 7_000, date: addDays(cutoff, 1), categoryId: 'sys-dining' });
    const r = run(b, { prefs: { ...PREFS, monthStartDay: 15 } });
    expect(r.period.end).toBe(cutoff);
    expect(r.spendableMinor).toBe(300_000);
    expect(r.restOfMonthMinor).toBe(290_000);
  });

  it('reserves each weekly installment, credits partial payments and stops at payoff', () => {
    const { b, chk } = setup();
    const loan = b.account('Loan', 'auto_loan', -100_000, { debt: { paymentFrequency: 'weekly', nextPaymentDate: TODAY, minimumPaymentMinor: 10_000 } });
    expect(line(run(b), 'payments')).toBe(40_000);
    const pay = { fromAccountId: chk.id, toAccountId: loan.id, date: TODAY };
    b.transfer({ ...pay, amountMinor: 4_000 });
    expect(run(b).commitments.map(c => c.amountMinor)).toEqual([6_000, 10_000, 10_000, 10_000]);
    b.transfer({ ...pay, amountMinor: 96_000 });
    expect(run(b).commitments).toEqual([]);
  });

  it('caps the final installment and keeps dates anchored', () => {
    const { b } = setup();
    b.account('Loan', 'personal_loan', -15_000, { debt: { paymentFrequency: 'biweekly', nextPaymentDate: TODAY, minimumPaymentMinor: 10_000 } });
    expect(run(b).commitments.map(c => [c.date, c.amountMinor])).toEqual([[TODAY, 10_000], ['2026-12-24', 5_000]]);
  });

  it('counts planned transfers once, including unknown minimums and late transfers', () => {
    const { b, chk } = setup();
    for (const minimumPaymentMinor of [3_500, null]) {
      const c = b.account('Debt', 'credit_card', -100_000, { debt: { paymentDueDay: 20, minimumPaymentMinor } });
      const pay = (startDate: string) => rule({ kind: 'transfer', accountId: chk.id, toAccountId: c.id, startDate });
      const late = pay('2026-12-22');
      expect(line(run(b, { recurring: [late] }), 'payments')).toBe(10_000 + (minimumPaymentMinor ?? 0));
      expect(line(run(b, { recurring: [pay('2026-12-15'), late] }), 'payments')).toBe(20_000);
      c.isArchived = true;
    }
  });

  it('offsets only one installment with each planned dollar', () => {
    const { b, chk } = setup();
    const loan = b.account('Loan', 'auto_loan', -100_000, { debt: { paymentFrequency: 'weekly', nextPaymentDate: TODAY, minimumPaymentMinor: 10_000 } });
    const recurring = [rule({ kind: 'transfer', accountId: chk.id, toAccountId: loan.id, amountMinor: 12_000, startDate: TODAY })];
    expect(line(run(b, { recurring }), 'payments')).toBe(40_000);
  });

  it('does not offset this month’s budget with an older overdue bill', () => {
    const { b, chk } = setup();
    const recurring = [rule({ accountId: chk.id, categoryId: 'sys-groceries', amountMinor: 12_000, startDate: '2026-11-28', endDate: '2026-11-28' })];
    for (const category of ['sys-groceries', null]) {
      expect(run(b, { recurring, budgets: [budget(category, 50_000)] }).restOfMonthMinor).toBe(238_000);
    }
  });
});

it('keeps future dated loan transfers out of posted installment progress and reserves their principal once', () => {
  const { b, chk } = setup();
  const loan = b.account('Loan', 'personal_loan', -80_000, { debt: { nextPaymentDate: '2026-12-15', minimumPaymentMinor: 10_000 } });
  b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, date: '2026-12-12', amountMinor: 6_000 });
  const r = run(b);
  expect(line(r, 'future')).toBe(6_000);
  expect(line(r, 'payments')).toBe(4_000);
  expect(r.spendableMinor).toBe(300_000);
});

describe('Safe to Spend overlapping cash reservations', () => {
  it('keeps grocery cash unchanged when a pending purchase clears', () => {
    const { b, chk } = setup();
    const entry = b.entry({ type: 'expense', accountId: chk.id, categoryId: 'sys-groceries', amountMinor: 8_000, date: TODAY, status: 'pending' });
    for (const category of ['sys-groceries', null]) {
      const budgets = [budget(category, 50_000)];
      const r = run(b, { budgets });
      expect(line(r, 'pending')).toBe(8_000);
      expect(line(r, 'budgets')).toBe(42_000);
      expect(r.restOfMonthMinor).toBe(250_000);
      expect(entry.status).toBe('pending');
      entry.status = 'posted';
      expect(run(b, { budgets }).restOfMonthMinor).toBe(r.restOfMonthMinor);
      entry.status = 'pending';
    }
  });

  it('uses pending split lines only in their own category and dates', () => {
    const { b, chk } = setup();
    for (const date of [TODAY, '2026-11-29']) {
      b.entry({ type: 'expense', accountId: chk.id, date, status: 'pending', amountMinor: 8_000, splits: [
        { categoryId: 'sys-groceries', amountMinor: 5_000 }, { categoryId: 'sys-dining', amountMinor: 3_000 },
      ] });
    }
    const r = run(b, { budgets: [budget('sys-groceries', 50_000), budget('sys-dining', 20_000)] });
    expect(line(r, 'pending')).toBe(16_000);
    expect(line(r, 'budgets')).toBe(45_000);
    expect(r.discretionaryBudgetMinor).toBe(17_000);
  });

  it('counts a parent and its child once across monthly and custom windows', () => {
    const { b } = setup();
    b.state.categories.find(c => c.id === 'sys-groceries')!.parentCategoryId = 'sys-housing';
    const dates = { period: 'custom' as const, startDate: '2026-12-01', endDate: '2026-12-31' };
    for (const customParent of [true, false]) {
      const budgets = [budget('sys-housing', 50_000, customParent ? dates : {}),
        budget('sys-groceries', 20_000, customParent ? {} : dates)];
      expect(line(run(b, { budgets }), 'budgets')).toBe(50_000);
      expect(line(run(b, { budgets: budgets.reverse() }), 'budgets')).toBe(50_000);
    }
  });

  it('keeps an essential child inside a discretionary parent without reserving it twice', () => {
    const { b } = setup();
    b.state.categories.find(c => c.id === 'sys-groceries')!.parentCategoryId = 'sys-dining';
    const budgets = [budget('sys-dining', 50_000), budget('sys-groceries', 20_000,
      { period: 'custom', startDate: TODAY, endDate: '2026-12-20' })];
    const r = run(b, { budgets });
    expect(line(r, 'budgets')).toBe(20_000);
    expect(r.discretionaryBudgetMinor).toBe(30_000);
  });

  it('holds all of a shorter essential budget when it ends before payday', () => {
    const { b } = setup();
    const budgets = [budget('sys-groceries', 20_000, { period: 'custom', startDate: TODAY, endDate: '2026-12-14' }),
      budget('sys-groceries', 22_000)];
    const payday = { frequency: 'monthly' as const, days: [20], weekend: 'same' as const };
    expect(line(run(b, { budgets, payday }), 'budgets')).toBe(20_000);
  });

  it('uses the latest closed statement for unbilled purchases and keeps pending charges separate', () => {
    const { b } = setup();
    const card = b.account('Second card', 'credit_card');
    const purchase = { type: 'expense' as const, accountId: card.id, categoryId: 'sys-groceries', amountMinor: 8000 };
    b.entry({ ...purchase, date: '2026-10-01' });
    expect(line(run(b), 'cards')).toBe(0);
    b.statement({ accountId: card.id, statementDate: '2026-09-30', dueDate: '2026-10-20', statementBalanceMinor: 0, minimumPaymentMinor: 0 });
    expect(line(run(b), 'cards')).toBe(8000);
    b.statement({ accountId: card.id, statementDate: '2026-11-30', dueDate: '2026-12-20', statementBalanceMinor: 8000, minimumPaymentMinor: 500 });
    b.entry({ ...purchase, status: 'pending', date: '2026-11-29', amountMinor: 1200 });
    b.entry({ ...purchase, date: '2026-12-02', amountMinor: 3000 });
    expect(line(run(b), 'cards')).toBe(4200);
  });

  it('counts the largest active room once per category after proration', () => {
    const { b } = setup();
    const dates = { period: 'custom' as const, startDate: '2026-12-01', endDate: '2026-12-31' };
    const budgets = [budget('sys-groceries', 50_000), budget('sys-groceries', 50_000, dates),
      budget('sys-groceries', 120_000, { ...dates, endDate: '2027-01-22' }), budget('sys-housing', 25_000)];
    expect(line(run(b, { budgets }), 'budgets')).toBe(85_000);
    expect(line(run(b, { budgets: budgets.reverse() }), 'budgets')).toBe(85_000);
  });

  it('reserves only fees between spendable accounts and the full amount leaving for savings', () => {
    const { b, chk, sav } = setup();
    const cash = b.account('Cash', 'cash');
    const transfer = { fromAccountId: chk.id, date: TODAY, amountMinor: 15_000, feeMinor: 200, status: 'pending' as const };
    b.transfer({ ...transfer, toAccountId: cash.id });
    expect(run(b).restOfMonthMinor).toBe(299_800);
    expect(run(b).pendingInMinor).toBe(0);
    b.transfer({ ...transfer, toAccountId: sav.id });
    expect(line(run(b), 'pending')).toBe(15_400);
  });

  it('keeps separate savings plans and goal money in checking, excluding savings balances', () => {
    const { b, chk, sav } = setup();
    const goals = [goal({ accountId: chk.id }), goal({ accountId: sav.id })];
    const contributions = goals.map(g => contrib(g.id, 20_000));
    const recurring = [rule({ kind: 'transfer', accountId: chk.id, toAccountId: sav.id })];
    expect(run(b, { goals, contributions, recurring }).restOfMonthMinor).toBe(270_000);
  });
});

describe('small manual bills', () => {
  function forecast(dates: string[], withRule = false) {
    const { b, chk } = setup();
    const bud = budget(null, 200_000);
    for (const date of dates) b.entry({ type: 'expense', accountId: chk.id, amountMinor: 6000, date, merchant: 'Phone', categoryId: 'sys-utilities' });
    const today = '2026-12-10';
    const p = budgetProgress(bud, b.state, budgetPeriod(bud, today, PREFS))!;
    const recurring = withRule ? [rule({ accountId: chk.id, name: 'Phone', merchant: 'Phone', categoryId: 'sys-utilities', amountMinor: 6000, startDate: '2026-12-05' })] : [];
    return projectBudget(p, today, { state: b.state, recurring });
  }
  it('never treats charges paid by hand as a bill on its own', () => {
    expect(forecast(['2026-10-05', '2026-11-05', '2026-12-05'])?.projectedMinor).toBe(18600);
    // A bill due on the same day as a charge: both count until you link them.
    expect(forecast(['2026-12-05'], true)?.projectedMinor).toBe(24600);
  });
  it('does not infer a monthly bill from two charges or frequent purchases', () => {
    expect(forecast(['2026-11-05', '2026-12-05'])?.projectedMinor).toBe(18600);
    expect(forecast(['2026-10-05', '2026-11-05', '2026-12-05', '2026-12-08'])?.projectedMinor).toBe(37200);
  });
});

it('nets a linked bill refund without reducing the everyday pace', () => {
  const { b, chk } = setup();
  const bud = budget(null, 200_000);
  const bill = b.entry({ type: 'expense', accountId: chk.id, categoryId: 'sys-utilities', amountMinor: 6000, merchant: ' PHONE ', date: '2026-12-05' });
  const phone = rule({ accountId: chk.id, name: 'Phone', amountMinor: 6000, categoryId: 'sys-utilities', startDate: '2026-12-05', handled: [{ date: '2026-12-05', outcome: 'posted', entryId: bill.id }] });
  b.entry({ type: 'refund', accountId: chk.id, categoryId: 'sys-utilities', amountMinor: 1000, refundOfId: bill.id, date: '2026-12-06' });
  b.entry({ type: 'expense', accountId: chk.id, categoryId: 'sys-dining', amountMinor: 2000, date: '2026-12-07' });
  const p = budgetProgress(bud, b.state, budgetPeriod(bud, TODAY, PREFS))!;
  expect(projectBudget(p, TODAY, { state: b.state, recurring: [phone] })).toMatchObject({
    projectedMinor: 11200, parts: { billsMinor: 5000, everydayProjectedMinor: 6200 },
  });
});

it('requires the same account and posted history for a small monthly bill', () => {
  const { b, chk } = setup();
  const bud = budget(null, 200_000);
  const other = b.account('Other', 'checking', 50_000);
  const detail = { type: 'expense' as const, categoryId: 'sys-utilities', amountMinor: 6000, merchant: 'Phone' };
  b.entry({ ...detail, accountId: other.id, date: '2026-10-05' });
  b.entry({ ...detail, accountId: chk.id, date: '2026-10-05', status: 'pending' });
  b.entry({ ...detail, accountId: chk.id, date: '2026-11-05' });
  b.entry({ ...detail, accountId: chk.id, date: '2026-12-05' });
  const p = budgetProgress(bud, b.state, budgetPeriod(bud, TODAY, PREFS))!;
  expect(projectBudget(p, TODAY, { state: b.state, recurring: [] })?.parts.billsMinor).toBe(0);
});

describe('budget tab financial reconciliation', () => {
  const category = 'sys-dining';
  it.each([true, false])('isolates custom from monthly spending (custom first: %s)', customFirst => {
    const { b, chk } = setup();
    for (const [date, amountMinor] of [['2026-12-02', 20_000], ['2026-12-09', 60_000]] as const) {
      b.entry({ type: 'expense', accountId: chk.id, date, amountMinor, categoryId: category });
    }
    const month = budget(category, 100_000);
    const week = budget(category, 100_000, { period: 'custom', startDate: '2026-12-01', endDate: '2026-12-07' });
    const { rows, monthlySpending } = budgetRows(customFirst ? [week, month] : [month, week], b.state, TODAY, PREFS);
    expect(rows.find(r => r.budget === week)?.spentMinor).toBe(20_000);
    expect(monthlySpending.get('USD')?.get(category)).toBe(80_000);
    expect(budgetTotals(rows, 'USD', TODAY)).toMatchObject({ spentMinor: 80_000, remainingMinor: 20_000 });
  });

  it('reserves bills once for overlapping limits and ignores paused, skipped and foreign bills', () => {
    const { b, chk } = setup();
    const today = '2026-06-15';
    for (const date of ['2026-06-01', '2026-06-12']) {
      b.entry({ type: 'expense', accountId: chk.id, date, amountMinor: 20_000, categoryId: category });
    }
    const bill = rule({ accountId: chk.id, categoryId: category, amountMinor: 30_000, startDate: '2026-06-23' });
    const context = { state: b.state, recurring: [
      bill, rule({ ...bill, isPaused: true }), rule({ ...bill, handled: [{ date: bill.startDate, outcome: 'skipped' }] }),
    ] };
    const { rows } = budgetRows([budget(category, 100_000), budget(null, 100_000), budget(category, 100_000, { currencyCode: 'EUR' })], b.state, today, PREFS);
    const due = new Map(rows.map(p => [p.budget.id, budgetBillsDue(p, context)]));
    expect(budgetTotals(rows, 'USD', today, due)).toMatchObject({ billsDue: 30_000, remainingMinor: 60_000, perDayMinor: 1875 });
    expect(budgetTotals(rows, 'EUR', today, due)?.billsDue).toBe(0);
    expect(projectBudget(rows[0]!, today, context)).toMatchObject({ projectedMinor: 110_000, willExceed: true });
    expect(dailyBudget(100, 101, 3)).toBe(0);
    expect(dailyBudget(100, 0, 3)).toBe(33);
  });
});

describe('budget and Home reconciliation', () => {
  it('warns on a committed shortfall even before there is enough history to extrapolate', () => {
    const { b, chk } = setup();
    const today = '2026-12-01';
    const categoryId = 'sys-dining';
    b.entry({ type: 'expense', accountId: chk.id, categoryId, amountMinor: 500, date: today });
    const recurring = [rule({ accountId: chk.id, categoryId, amountMinor: 9900 })];
    const projection = { state: b.state, recurring };
    const overview = budgetOverview([budget(categoryId, 10_000)], projection, today, PREFS, 'USD');
    expect(overview.totals).toMatchObject({ billsDue: 9900, perDayMinor: 0 });
    expect(overview.needs).toHaveLength(1);
    const home = priorities({
      today, currency: 'USD', safe: run(b, { today, recurring }), projection,
      budgets: [{ ...overview.needs[0]!, name: 'Dining' }], goals: [], contributedThisMonth: new Map(),
      insights: [], leadDays: 5, money: String, categoryName: String,
    });
    expect(home.find(p => p.kind === 'budget_projected')?.amountMinor).toBe(400);
  });

  it('keeps weekly charges beyond cycle 600 on Budget and the recurring schedule', () => {
    const { b, chk } = setup();
    const r = rule({ accountId: chk.id, frequency: 'weekly', startDate: '2010-01-04', categoryId: 'sys-dining', amountMinor: 1250 });
    const o = budgetOverview([budget(null, 10_000)], { state: b.state, recurring: [r] }, TODAY, PREFS, 'USD');
    expect(o.totals?.billsDue).toBe(5000); // December 7, 14, 21, 28
    expect(dueOccurrences([r], TODAY).at(-1)?.date).toBe('2026-12-07');
    expect(nextOccurrence(r, TODAY)).toBe('2026-12-14');
    expect(upcomingOccurrences([r], TODAY, 21).map(x => x.date)).toEqual(['2026-12-14', '2026-12-21', '2026-12-28']);
  });

  it('applies a prior-period refund once when a future bill is still due', () => {
    const { b, chk } = setup();
    const categoryId = 'sys-dining';
    const purchase = b.entry({ type: 'expense', accountId: chk.id, categoryId, date: '2026-11-30', amountMinor: 3000 });
    b.entry({ type: 'refund', accountId: chk.id, categoryId, refundOfId: purchase.id, date: '2026-12-01', amountMinor: 2000 });
    const recurring = [rule({ accountId: chk.id, categoryId, amountMinor: 11_000 })];
    const o = budgetOverview([budget(categoryId, 10_000)], { state: b.state, recurring }, TODAY, PREFS, 'USD');
    expect(o.totals).toMatchObject({ spentMinor: -2000, billsDue: 11_000, remainingMinor: 12_000 });
    expect(o.rows[0]!.projection?.projectedMinor).toBe(9000);
    expect(o.needs).toHaveLength(0);
  });
});

describe('pending budget reservations', () => {
  it('limits the offset to cash held after a card overpayment', () => {
    const { b, card, chk } = setup();
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, date: TODAY, amountMinor: 5_000 });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 12_000,
      date: TODAY, categoryId: 'sys-groceries', status: 'pending' });
    const result = run(b, { budgets: [budget('sys-groceries', 50_000)] });
    expect(line(result, 'cards')).toBe(7_000);
    expect(line(result, 'budgets')).toBe(43_000);
  });

  it('reserves groceries once as a card purchase moves from pending to posted', () => {
    const { b, card } = setup();
    const budgets = [budget('sys-groceries', 50_000)];
    const charge = b.entry({ type: 'expense', accountId: card.id, amountMinor: 12_000,
      date: TODAY, categoryId: 'sys-groceries', status: 'pending' });
    const pending = run(b, { budgets });
    expect(line(pending, 'cards')).toBe(12_000);
    expect(line(pending, 'budgets')).toBe(38_000);
    charge.status = 'posted';
    expect(run(b, { budgets }).restOfMonthMinor).toBe(pending.restOfMonthMinor);
  });

  it.each(['chk', 'card'] as const)('keeps excluded pending expenses outside the budget on %s', key => {
    const accounts = setup();
    const { b } = accounts;
    b.entry({ type: 'expense', accountId: accounts[key].id, amountMinor: 12_000,
      date: TODAY, categoryId: 'sys-groceries', status: 'pending', excludeBudget: true });
    const result = run(b, { budgets: [budget('sys-groceries', 50_000)] });
    expect(line(result, 'budgets')).toBe(50_000);
    expect(result.restOfMonthMinor).toBe(238_000);
  });
});

describe('partial holds on pending card purchases', () => {
  it.each([true, false])('shares the hold proportionally regardless of sync order (split %s)', split => {
    const { b, chk, card } = setup();
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, date: TODAY, amountMinor: 4_000 });
    const purchase = { type: 'expense', accountId: card.id, date: TODAY, status: 'pending' } as const;
    const splits = [
      { categoryId: 'sys-groceries', amountMinor: 6_000 },
      { categoryId: 'sys-dining', amountMinor: 2_000 },
    ];
    if (split) b.entry({ ...purchase, amountMinor: 8_000, splits });
    else for (const part of splits) b.entry({ ...purchase, ...part });
    const calculate = () => run(b, { budgets: [budget('sys-groceries', 50_000), budget('sys-dining', 20_000)] });
    const first = calculate();
    b.state.entries = [...b.state.entries].reverse();
    b.state.postings = [...b.state.postings].reverse();
    const second = calculate();
    expect(first.restOfMonthMinor).toBe(second.restOfMonthMinor);
    expect(line(first, 'cards')).toBe(4_000);
    expect(line(first, 'budgets')).toBe(47_000);
    expect(first.discretionaryBudgetMinor).toBe(19_000);
  });
});

it('assigns an indivisible cent consistently across equal card charges', () => {
  const { b, chk, card } = setup();
  b.transfer({ fromAccountId: chk.id, toAccountId: card.id, date: TODAY, amountMinor: 199 });
  for (const categoryId of ['sys-groceries', 'sys-dining']) {
    b.entry({ type: 'expense', accountId: card.id, date: TODAY, status: 'pending', categoryId, amountMinor: 100 });
  }
  const budgets = [budget('sys-groceries', 100), budget('sys-dining', 100)];
  for (let i = 0; i < 2; i++) {
    const result = run(b, { budgets });
    expect(line(result, 'cards')).toBe(1);
    expect(line(result, 'budgets')).toBe(100);
    expect(result.discretionaryBudgetMinor).toBe(99);
    b.state.entries = [...b.state.entries].reverse();
  }
});

describe('Safe to spend budget activation', () => {
  const nextMonth = { amounts: [{ effectiveFrom: '2027-01-01', amountMinor: 20_000 }] };

  it('keeps the overall reserve until a category budget takes effect', () => {
    const { b } = setup();
    const budgets = [budget(null, 50_000), budget('sys-groceries', 20_000, nextMonth)];
    expect(line(run(b, { budgets }), 'budgets')).toBe(50_000);
    expect(line(run(b, { budgets, today: '2027-01-01' }), 'budgets')).toBe(20_000);
  });

  it('does not let a future parent hide a current discretionary child', () => {
    const { b } = setup();
    b.state.categories.find(c => c.id === 'sys-dining')!.parentCategoryId = 'sys-groceries';
    const budgets = [budget('sys-groceries', 20_000, nextMonth), budget('sys-dining', 8_000,
      { period: 'custom', startDate: TODAY, endDate: '2026-12-14' })];
    const payday = { frequency: 'monthly' as const, days: [20], weekend: 'same' as const };
    expect(run(b, { budgets, payday }).discretionaryBudgetMinor).toBe(8_000);
  });

  it('still respects an active category budget with no room left', () => {
    const { b, chk } = setup();
    b.entry({ type: 'expense', date: TODAY, accountId: chk.id, categoryId: 'sys-groceries', amountMinor: 20_000 });
    const budgets = [budget(null, 50_000), budget('sys-groceries', 20_000)];
    expect(line(run(b, { budgets }), 'budgets')).toBe(0);
  });
});

it('keeps linked pending bill splits in the budget forecast until posted', () => {
  const { b, chk } = setup();
  const bill = rule({ accountId: chk.id, categoryId: 'sys-groceries', startDate: TODAY, amountMinor: 10_000 });
  const payment = b.entry({ type: 'expense', accountId: chk.id, date: TODAY, status: 'pending',
    amountMinor: 9_000, splits: [
      { categoryId: 'sys-groceries', amountMinor: 7_000 },
      { categoryId: 'sys-dining', amountMinor: 2_000 },
    ] });
  const budgets = [budget('sys-groceries', 20_000), budget('sys-dining', 10_000)];
  const view = () => budgetOverview(budgets, { state: b.state, recurring: [bill] }, TODAY, PREFS, 'USD');
  expect(view().totals?.billsDue).toBe(10_000);
  bill.handled = [{ date: TODAY, outcome: 'posted', entryId: payment.id }];
  const pending = view();
  expect(pending.totals).toMatchObject({ spentMinor: 0, billsDue: 9_000 });
  expect(pending.rows.find(r => r.budget.categoryId === 'sys-groceries')?.projection?.projectedMinor).toBe(7_000);
  payment.excludeBudget = true;
  expect(view().totals?.billsDue).toBe(0);
  payment.excludeBudget = false;
  payment.status = 'posted';
  expect(view().totals).toMatchObject({ spentMinor: 9_000, billsDue: 0 });
});

it('reserves December arrears and January’s next occurrence on New Year’s Day', () => {
  const { b, chk } = setup();
  const recurring = [rule({ accountId: chk.id, categoryId: 'sys-utilities', amountMinor: 6_000,
    frequency: 'monthly', startDate: '2026-12-31' })];
  const result = run(b, { recurring, today: '2027-01-01' });
  expect(line(result, 'bills')).toBe(12_000);
  expect(result.restOfMonthMinor).toBe(288_000);
});
