import { describe, expect, it } from 'vitest';
import { defaultCategories } from '@/domain/categories';
import { dueOccurrences, monthlyEquivalent, nextOccurrence, occurrenceDate, occurrencesThrough, upcomingOccurrences, validateRule, MAX_OVERDUE, type RuleInput } from '@/domain/recurring';
import type { Account, RecurringRule } from '@/domain/types';

const rule = (o: Partial<RecurringRule> = {}): RecurringRule => ({
  id: 'r1', name: 'Rent', kind: 'expense', accountId: 'chk', amountMinor: 100_000, categoryId: 'sys-housing', frequency: 'monthly',
  startDate: '2026-01-31', isPaused: false, handled: [], createdAt: '', updatedAt: '', ...o,
});

describe('due dates', () => {
  it('monthly rules keep their day, clamped in short months, and come back to it', () => {
    expect([0, 1, 2, 3].map((n) => occurrenceDate('2026-01-31', 'monthly', n))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    expect(occurrenceDate('2024-01-31', 'monthly', 1)).toBe('2024-02-29'); // leap year
  });

  it('weekly, every two weeks, quarterly and yearly', () => {
    expect(occurrenceDate('2026-12-30', 'weekly', 1)).toBe('2027-01-06');
    expect(occurrenceDate('2026-12-30', 'biweekly', 2)).toBe('2027-01-27');
    expect(occurrenceDate('2026-11-30', 'quarterly', 1)).toBe('2027-02-28');
    expect(occurrenceDate('2024-02-29', 'yearly', 1)).toBe('2025-02-28');
  });

  it('stops at the end date', () => {
    expect(occurrencesThrough(rule({ startDate: '2026-01-15', endDate: '2026-03-15' }), '2026-12-31')).toEqual(['2026-01-15', '2026-02-15', '2026-03-15']);
  });
});

describe('what is due', () => {
  const r = rule({ startDate: '2026-10-15' });

  it('lists past-due dates until each is confirmed or skipped', () => {
    expect(dueOccurrences([r], '2026-12-20').map((o) => o.date)).toEqual(['2026-10-15', '2026-11-15', '2026-12-15']);
    const handled = rule({ startDate: '2026-10-15', handled: [{ date: '2026-10-15', outcome: 'posted', entryId: 'e' }, { date: '2026-11-15', outcome: 'skipped' }] });
    expect(dueOccurrences([handled], '2026-12-20').map((o) => o.date)).toEqual(['2026-12-15']);
  });

  it('a date is due on the day itself, not before', () => {
    expect(dueOccurrences([r], '2026-10-14')).toEqual([]);
    expect(dueOccurrences([r], '2026-10-15')[0]?.daysUntil).toBe(0);
  });

  it('paused rules show nothing, and an old start date can’t flood the list', () => {
    expect(dueOccurrences([rule({ isPaused: true })], '2026-12-20')).toEqual([]);
    expect(dueOccurrences([rule({ frequency: 'weekly', startDate: '2026-01-01' })], '2026-12-20')).toHaveLength(MAX_OVERDUE);
  });

  it('upcoming lists later dates in the window only', () => {
    expect(upcomingOccurrences([r], '2026-12-20', 30).map((o) => o.date)).toEqual(['2027-01-15']);
    expect(upcomingOccurrences([r], '2026-12-20', 10)).toEqual([]);
    expect(nextOccurrence(r, '2026-12-20')).toBe('2027-01-15');
    expect(nextOccurrence(rule({ endDate: '2026-12-31', startDate: '2026-10-15' }), '2026-12-20')).toBeNull();
  });

  it('monthly equivalent of a weekly bill is 52/12 of it', () => {
    expect(monthlyEquivalent(1_200, 'weekly')).toBe(5_200);
    expect(monthlyEquivalent(12_000, 'yearly')).toBe(1_000);
  });
});

describe('validation', () => {
  const acc = (id: string, o: Partial<Account> = {}) => ({ id, name: id, accountType: 'checking', currencyCode: 'USD', isArchived: false, openingDate: '2026-01-01', ...o }) as Account;
  const ctx = { accounts: [acc('chk'), acc('sav'), acc('eur', { currencyCode: 'EUR' }), acc('old', { isArchived: true }), acc('card', { accountType: 'credit_card' })], categories: defaultCategories('') };
  const ok: RuleInput = { name: 'Rent', kind: 'expense', accountId: 'chk', amountMinor: 100_000, categoryId: 'sys-housing', frequency: 'monthly', startDate: '2026-12-01' };
  const errs = (o: Partial<RuleInput>) => validateRule({ ...ok, ...o }, ctx, '2026-12-15');

  it('accepts a normal rule', () => expect(errs({})).toEqual({}));
  it('needs a name, a positive amount, and an expense category for expenses', () => {
    expect(errs({ name: ' ' }).name).toBeTruthy();
    expect(errs({ amountMinor: 0 }).amountMinor).toBeTruthy();
    expect(errs({ categoryId: null }).categoryId).toBeTruthy();
    expect(errs({ kind: 'income', categoryId: 'sys-housing' }).categoryId).toMatch(/income/);
  });
  it('transfers need two different accounts in the same currency, and no category', () => {
    expect(errs({ kind: 'transfer', categoryId: null, toAccountId: 'sav' })).toEqual({});
    expect(errs({ kind: 'transfer', categoryId: null, toAccountId: 'chk' }).toAccountId).toBeTruthy();
    expect(errs({ kind: 'transfer', categoryId: null, toAccountId: 'eur' }).toAccountId).toMatch(/same currency/);
    expect(errs({ kind: 'transfer', categoryId: null, toAccountId: 'card' })).toEqual({}); // paying a card is fine
    expect(errs({ toAccountId: 'sav' }).toAccountId).toBeTruthy();
  });
  it('refuses archived accounts, income into a card, and start dates far in the past', () => {
    expect(errs({ accountId: 'old' }).accountId).toMatch(/archived/);
    expect(errs({ kind: 'income', accountId: 'card', categoryId: 'sys-salary' }).accountId).toBeTruthy();
    expect(errs({ startDate: '2025-01-01' }).startDate).toBeTruthy();
    expect(errs({ endDate: '2026-11-01' }).endDate).toBeTruthy();
  });
});
