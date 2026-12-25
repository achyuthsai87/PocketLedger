/**
 * Planning figures that once misled, with the expected numbers worked out by hand (cents). Today is Dec 10, 2026.
 */
import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { addDays, DEFAULT_PERIOD_PREFS, makeDate } from '@/domain/dates';
import { upcomingPayments, withLoanPayment } from '@/domain/debt';
import { safeToSpend, type SafeToSpendInput } from '@/domain/safeToSpend';
import type { Budget, DebtProfile, Goal, GoalContribution, RecurringRule } from '@/domain/types';
import { transferDraftFromEntry } from '@/domain/validation';

const TODAY = '2026-12-10';
const run = (b: Book, o: Partial<SafeToSpendInput> = {}) => safeToSpend({ state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, ...o });
const held = (r: ReturnType<typeof safeToSpend>, key: string) => r.lines.find((l) => l.key === key)?.amountMinor ?? 0;
const buy = (b: Book, accountId: string, amountMinor: number, date = TODAY, status: 'posted' | 'pending' = 'posted') => b.entry({ type: 'expense', accountId, amountMinor, date, categoryId: 'sys-groceries', status });

describe('card purchases and Safe to spend', () => {
  const setup = (owed = 0) => {
    const b = new Book();
    return { b, chk: b.account('Checking', 'checking', 200_000), card: b.account('Visa', 'credit_card', -owed) };
  };

  it('1,900.00 on a card leaves 100.00 of 2,000.00', () => {
    const { b, card } = setup();
    buy(b, card.id, 190_000);
    const r = run(b);
    expect(r.spendableMinor).toBe(200_000);
    expect(r.restOfMonthMinor).toBe(10_000);
  });

  it('budgeted groceries on a card never raise the figure', () => {
    const { b, card } = setup();
    const budgets = [{ id: 'g', categoryId: 'sys-groceries', currencyCode: 'USD', period: 'monthly', amounts: [{ effectiveFrom: '2026-01-01', amountMinor: 40_000 }], createdAt: NOW, updatedAt: NOW } as Budget];
    expect(run(b, { budgets }).restOfMonthMinor).toBe(160_000);
    buy(b, card.id, 40_000);
    expect(run(b, { budgets }).restOfMonthMinor).toBe(160_000);
  });

  it('paying the card swaps the purchase for the payment', () => {
    const { b, chk, card } = setup();
    buy(b, card.id, 50_000);
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 50_000, date: TODAY, status: 'pending' });
    expect(run(b).restOfMonthMinor).toBe(150_000);
    b.state.entries.at(-1)!.status = 'posted';
    expect(run(b).restOfMonthMinor).toBe(150_000);
  });

  it('a refund and a pending purchase are both counted', () => {
    const { b, card } = setup();
    const e = buy(b, card.id, 30_000);
    b.entry({ type: 'refund', accountId: card.id, amountMinor: 10_000, date: TODAY, categoryId: 'sys-groceries', refundOfId: e.id });
    buy(b, card.id, 5_000, TODAY, 'pending');
    expect(held(run(b), 'cards')).toBe(25_000);
  });

  it('a carried balance is not a new purchase', () => {
    const { b, card } = setup(500_000);
    expect(held(run(b), 'cards')).toBe(0);
    buy(b, card.id, 6_000);
    expect(held(run(b), 'cards')).toBe(6_000);
    expect(held(run(b, { today: addDays(TODAY, 56) }), 'cards')).toBe(0);
  });

  it('with a statement: its minimum is held, then only what was bought since', () => {
    const { b, chk, card } = setup();
    buy(b, card.id, 40_000, '2026-11-20');
    b.statement({ accountId: card.id, statementDate: '2026-11-25', dueDate: '2026-12-20', statementBalanceMinor: 40_000, minimumPaymentMinor: 3_500 });
    buy(b, card.id, 12_000);
    let r = run(b);
    expect([held(r, 'payments'), held(r, 'cards')]).toEqual([3_500, 12_000]);
    // 450.00 pays the 400.00 bill and 50.00 of the 120.00 bought since.
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 45_000, date: TODAY });
    r = run(b);
    expect([held(r, 'payments'), held(r, 'cards')]).toEqual([0, 7_000]);
  });

  it('an estimated minimum and the purchase it would pay are held once', () => {
    const b = new Book();
    b.account('Checking', 'checking', 200_000);
    const card = b.account('Visa', 'credit_card', 0, { debt: { minimumPaymentMinor: 2_500, paymentDueDay: 20 } });
    buy(b, card.id, 10_000);
    const r = run(b);
    expect([held(r, 'payments'), held(r, 'cards')]).toEqual([2_500, 7_500]);
  });
});

describe('loan schedule', () => {
  const debt: DebtProfile = { minimumPaymentMinor: 50_000, paymentFrequency: 'monthly', nextPaymentDate: '2026-01-15' };
  /** 11 payments of 500.00, Jan to Nov, then anything extra. */
  const next = (d: DebtProfile, extra?: { amountMinor: number; extraPrincipalMinor?: number }) => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 2_000_000);
    const loan = b.account('Loan', 'auto_loan', -2_000_000, { debt: d });
    const pay = { fromAccountId: chk.id, toAccountId: loan.id };
    for (let m = 1; m <= 11; m++) b.transfer({ ...pay, amountMinor: 50_000, date: makeDate(2026, m, 15) });
    if (extra) b.transfer({ ...pay, date: '2026-11-20', ...extra });
    return upcomingPayments(b.state, TODAY, 5, 45).map((p) => [p.dueDate, p.amountMinor, p.status]);
  };
  const changed = (amountMinor: number, from: string): DebtProfile => ({ ...debt, minimumPaymentMinor: amountMinor, paymentAmounts: withLoanPayment(debt, amountMinor, from) });

  it('a new payment amount applies from its date and leaves paid installments paid', () => {
    expect(next(changed(55_000, TODAY))).toEqual([['2026-12-15', 55_000, 'due_soon'], ['2027-01-15', 55_000, 'upcoming']]);
    expect(next(changed(45_000, TODAY))).toEqual([['2026-12-15', 45_000, 'due_soon'], ['2027-01-15', 45_000, 'upcoming']]);
    expect(next(changed(55_000, '2027-01-01'))).toEqual([['2026-12-15', 50_000, 'due_soon'], ['2027-01-15', 55_000, 'upcoming']]);
  });

  it('dating it at the start of the schedule corrects a mistake instead', () => {
    const typo = { ...debt, minimumPaymentMinor: 5_000 };
    expect(withLoanPayment(typo, 50_000, '2026-01-15')).toBeNull();
  });

  it('a second change keeps the first, and a history an older version left behind is ignored', () => {
    const once = changed(55_000, '2026-06-01');
    expect(withLoanPayment(once, 60_000, TODAY)?.map((p) => p.amountMinor)).toEqual([50_000, 55_000, 60_000]);
    expect(next({ ...once, minimumPaymentMinor: 50_000 })[0]).toEqual(['2026-12-15', 50_000, 'due_soon']);
  });

  it('extra principal leaves the next payments due; unmarked money still pays ahead', () => {
    const both = [['2026-12-15', 50_000, 'due_soon'], ['2027-01-15', 50_000, 'upcoming']];
    expect(next(debt, { amountMinor: 100_000, extraPrincipalMinor: 100_000 })).toEqual(both);
    expect(next(debt, { amountMinor: 150_000, extraPrincipalMinor: 100_000 })).toEqual(both.slice(1));
    expect(next(debt, { amountMinor: 100_000 })).toEqual([]);
  });

  it('extra principal is only for loans, never more than the payment, and survives an edit', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const card = b.account('Visa', 'credit_card', -50_000);
    const loan = b.account('Loan', 'auto_loan', -500_000, { debt });
    const base = { fromAccountId: chk.id, amountMinor: 10_000, date: TODAY };
    expect(() => b.transfer({ ...base, toAccountId: card.id, extraPrincipalMinor: 1 })).toThrow();
    expect(() => b.transfer({ ...base, toAccountId: loan.id, extraPrincipalMinor: 10_001 })).toThrow();
    const e = b.transfer({ ...base, toAccountId: loan.id, extraPrincipalMinor: 4_000 });
    expect(transferDraftFromEntry(e, b.lines(e.id))?.extraPrincipalMinor).toBe(4_000);
  });
});

it('an archived goal holds nothing back', () => {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 200_000);
  const goal: Goal = { id: 'g', name: 'Trip', targetMinor: 50_000, currencyCode: 'USD', accountId: chk.id, isArchived: false, createdAt: NOW, updatedAt: NOW };
  const contributions: GoalContribution[] = [{ id: 'c', goalId: 'g', date: '2026-11-01', amountMinor: 50_000, createdAt: NOW }];
  expect(run(b, { goals: [goal], contributions }).restOfMonthMinor).toBe(150_000);
  expect(run(b, { goals: [{ ...goal, isArchived: true }], contributions }).restOfMonthMinor).toBe(200_000);
});

it('with no payday, rent on the 1st is held back before the month turns', () => {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 200_000);
  const recurring: RecurringRule[] = [{ id: 'r', name: 'Rent', kind: 'expense', accountId: chk.id, amountMinor: 150_000, frequency: 'monthly', startDate: '2027-01-01', categoryId: 'sys-housing', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW }];
  const on = (today: string) => run(b, { recurring, today });
  expect(on('2026-12-17')).toMatchObject({ pastMonthEnd: false, restOfMonthMinor: 200_000, period: { end: '2026-12-31' } });
  for (const d of ['2026-12-18', '2026-12-31', '2027-01-01']) expect(on(d).restOfMonthMinor).toBe(50_000);
  expect(on('2026-12-31')).toMatchObject({ pastMonthEnd: true, period: { end: '2027-01-14' }, daysLeft: 15 });
  // A payday still decides the window by itself.
  expect(run(b, { recurring, today: '2026-12-28', payday: { frequency: 'monthly', days: [31], weekend: 'same' } })).toMatchObject({ pastMonthEnd: false, restOfMonthMinor: 200_000 });
});
