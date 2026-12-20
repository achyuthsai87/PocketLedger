import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { billMatches } from '@/domain/billQuestions';
import { cashForecast } from '@/domain/cashForecast';
import { DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { cardMinimum, upcomingPayments } from '@/domain/debt';
import { allocatedByAccount, goalProgress } from '@/domain/goals';
import { makeCtx, validateStatement } from '@/domain/validation';
import type { Goal, GoalContribution, RecurringRule } from '@/domain/types';

describe('card minimums', () => {
  it('uses the larger of the percentage and the fixed amount, never more than owed', () => {
    expect(cardMinimum({ minimumPaymentMinor: 2_500, minimumRateBp: 500 }, 200_000)).toBe(10_000);
    expect(cardMinimum({ minimumPaymentMinor: 2_500, minimumRateBp: 500 }, 20_000)).toBe(2_500);
    expect(cardMinimum({ minimumPaymentMinor: 2_500 }, 1_000)).toBe(1_000);
    expect(cardMinimum({ minimumRateBp: 300 }, 100_000)).toBe(3_000);
    expect(cardMinimum({}, 100_000)).toBeNull();
  });

  it('a $2,000 card with 5% and a $25 floor reserves $100 when no statement is recorded', () => {
    const b = new Book();
    const card = b.account('Card', 'credit_card', -200_000, { debt: { paymentDueDay: 20, minimumPaymentMinor: 2_500, minimumRateBp: 500 } });
    const due = upcomingPayments(b.state, '2026-12-12', 5).find((p) => p.accountId === card.id)!;
    expect(due).toMatchObject({ source: 'estimate', label: 'minimum', amountMinor: 10_000 });
  });
});

describe('statements', () => {
  const b = new Book();
  const card = b.account('Card', 'credit_card', -50_000);
  b.statement({ accountId: card.id, statementDate: '2026-11-25', dueDate: '2026-12-20', statementBalanceMinor: 50_000, minimumPaymentMinor: 2_500 });
  const input = { accountId: card.id, statementDate: '2026-11-25', dueDate: '2026-12-20', statementBalanceMinor: 50_000, minimumPaymentMinor: 2_500 };
  const ctx = makeCtx(b.state);
  it('refuses a second statement closing the same day, but lets that statement be edited', () => {
    expect(validateStatement(input, ctx, { today: '2026-12-12' }).statementDate).toMatch(/already has a statement/);
    expect(validateStatement(input, ctx, { id: b.state.statements[0]!.id, today: '2026-12-12' })).toEqual({});
  });
  it('refuses a closing date in the future', () => {
    expect(validateStatement({ ...input, statementDate: '2026-12-25', dueDate: '2027-01-20' }, ctx, { today: '2026-12-12' }).statementDate).toMatch(/future/);
  });
});

let n = 0;
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: `r${++n}`, name: 'Salary', kind: 'income', amountMinor: 200_000, frequency: 'monthly', startDate: '2026-12-15', categoryId: 'sys-salary', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});

describe('pay that arrives early', () => {
  it('isn’t counted again on its payday', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking');
    for (const date of ['2026-09-15', '2026-10-15', '2026-11-16', '2026-12-13']) b.entry({ type: 'income', accountId: chk.id, amountMinor: 200_000, date, categoryId: 'sys-salary' });
    const f = cashForecast({ state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today: '2026-12-13', currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, payday: { frequency: 'monthly', days: [15], weekend: 'same' } });
    expect(f.events.filter((e) => e.kind === 'pay').map((e) => e.date)).toEqual(['2027-01-15']);
  });

  it('a recurring income recorded early is asked about, like a bill', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking');
    const pay = b.entry({ type: 'income', accountId: chk.id, amountMinor: 200_000, date: '2026-12-13', categoryId: 'sys-salary', merchant: 'Acme' });
    const salary = rule({ accountId: chk.id });
    expect(billMatches(b.state, [salary], '2026-12-13')).toMatchObject([{ rule: { id: salary.id }, date: '2026-12-15', entry: { id: pay.id } }]);
    // An expense never answers for income.
    expect(billMatches(b.state, [{ ...salary, kind: 'expense' }], '2026-12-13')).toEqual([]);
  });
});

describe('savings goals', () => {
  const goal: Goal = { id: 'g1', name: 'Trip', targetMinor: 100_000, currencyCode: 'USD', accountId: 'sav', isArchived: false, createdAt: NOW, updatedAt: NOW } as Goal;
  const c = (date: string, amountMinor: number): GoalContribution => ({ id: date, goalId: 'g1', date, amountMinor, createdAt: NOW, updatedAt: NOW } as GoalContribution);
  it('count a contribution only once its date arrives', () => {
    const list = [c('2026-12-01', 20_000), c('2026-12-30', 30_000)];
    expect(goalProgress(goal, list, '2026-12-12').savedMinor).toBe(20_000);
    expect(goalProgress(goal, list, '2026-12-30').savedMinor).toBe(50_000);
    expect(allocatedByAccount([goal], list, '2026-12-12').get('sav')).toBe(20_000);
  });
});
