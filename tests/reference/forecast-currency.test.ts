/** Reference dates and currency separation, worked out on a calendar by hand. */
import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { cashForecast } from '@/domain/cashForecast';
import { customPeriod, DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { paydaysBetween } from '@/domain/payday';
import { upcomingOccurrences } from '@/domain/recurring';
import { periodSummary } from '@/domain/reports';
import { safeToSpend, type SafeToSpendInput } from '@/domain/safeToSpend';
import { trackedPlans } from '@/domain/tracking';
import type { Goal, RecurringRule } from '@/domain/types';

const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: 'r', name: 'Rent', kind: 'expense', amountMinor: 100_000, frequency: 'monthly', startDate: '2027-01-31', categoryId: 'sys-housing', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});

describe('month boundaries', () => {
  it('a bill on the 31st falls on the last day of shorter months: Jan 31, Feb 28, Mar 31, Apr 30', () => {
    const dates = upcomingOccurrences([rule({ accountId: 'a' })], '2027-01-30', 95).map((o) => o.date);
    expect(dates).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  });

  it('pay on the 31st moves off weekends: Jan 29 (Fri, 31st is Sun), Feb 26 (Fri, 28th is Sun), Mar 31 (Wed)', () => {
    expect(paydaysBetween({ frequency: 'monthly', days: [31], weekend: 'before' }, '2027-01-01', '2027-03-31')).toEqual(['2027-01-29', '2027-02-26', '2027-03-31']);
  });

  it('every two weeks from Jan 8 gives three paydays in April 2027: Apr 2, 16, 30', () => {
    expect(paydaysBetween({ frequency: 'every_2_weeks', anchor: '2027-01-08' }, '2027-04-01', '2027-04-30')).toEqual(['2027-04-02', '2027-04-16', '2027-04-30']);
  });

  it('on Jan 31 the forecast runs to the end of February, and pay that varies counts nothing ahead', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const f = cashForecast({ state: b.state, recurring: [rule({ accountId: chk.id, startDate: '2027-02-10' })], budgets: [], goals: [], contributions: [], today: '2027-01-31', currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, payday: { frequency: 'varies' } });
    expect(f.to).toBe('2027-02-28');
    expect(f.events.filter((e) => e.kind === 'pay')).toEqual([]);
    // 1,000.00 − 1,000.00 rent on Feb 10 = 0.00 (no spending pace yet).
    expect(f.points.find((p) => p.date === '2027-02-10')!.balanceMinor).toBe(0);
  });
});

describe('USD and INR stay separate', () => {
  function books() {
    const b = new Book();
    const usd = b.account('Chase', 'checking', 200_000);
    const inr = b.account('HDFC', 'checking', 5_000_000, { currencyCode: 'INR' });
    b.entry({ type: 'expense', accountId: usd.id, amountMinor: 10_000, date: '2026-12-05', categoryId: 'sys-dining' });
    return { b, usd, inr };
  }
  const input = (b: Book, currency: string): SafeToSpendInput => ({ state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today: '2026-12-10', currency, prefs: DEFAULT_PERIOD_PREFS, leadDays: 5 });
  const dec = customPeriod('2026-12-01', '2026-12-31');

  it('spending in INR changes nothing in USD', () => {
    const { b, inr } = books();
    const before = { sts: safeToSpend(input(b, 'USD')).restOfMonthMinor, spent: periodSummary(b.state, dec, 'USD').spending };
    b.entry({ type: 'expense', accountId: inr.id, amountMinor: 250_000, date: '2026-12-06', categoryId: 'sys-dining' });
    expect({ sts: safeToSpend(input(b, 'USD')).restOfMonthMinor, spent: periodSummary(b.state, dec, 'USD').spending }).toEqual(before);
    expect(before).toEqual({ sts: 190_000, spent: 10_000 });
    expect(periodSummary(b.state, dec, 'INR').spending).toBe(250_000);
    expect(safeToSpend(input(b, 'INR')).spendableMinor).toBe(4_750_000);
  });

  it('sending money between them moves each side by its own amount and isn’t spending', () => {
    const { b, usd, inr } = books();
    b.transfer({ fromAccountId: usd.id, toAccountId: inr.id, amountMinor: 50_000, toAmountMinor: 4_150_000, date: '2026-12-07' });
    expect(safeToSpend(input(b, 'USD')).spendableMinor).toBe(140_000);
    expect(safeToSpend(input(b, 'INR')).spendableMinor).toBe(9_150_000);
    expect(periodSummary(b.state, dec, 'USD').spending).toBe(10_000);
    expect(periodSummary(b.state, dec, 'INR').spending).toBe(0);
  });

  it('kept separately, each currency sees only its own goals and budgets; together, both', () => {
    const goal = (id: string, currencyCode: string) => ({ id, name: id, targetMinor: 1, currencyCode, isArchived: false, createdAt: NOW, updatedAt: NOW } as Goal);
    const plans = { goals: [goal('u', 'USD'), goal('i', 'INR')], budgets: [], contributions: [] };
    expect(trackedPlans(plans, { mode: 'separate', currencies: ['USD', 'INR'], active: 'INR' }).goals.map((g) => g.id)).toEqual(['i']);
    expect(trackedPlans(plans, { mode: 'together', currencies: ['USD', 'INR'], active: 'USD' }).goals.map((g) => g.id)).toEqual(['u', 'i']);
    expect(trackedPlans(plans, { mode: 'single', currencies: ['USD'], active: 'USD' }).goals.map((g) => g.id)).toEqual(['u']);
  });
});
