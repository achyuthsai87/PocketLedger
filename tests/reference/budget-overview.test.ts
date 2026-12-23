import { expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { budgetOverview } from '@/domain/budgetOverview';
import { budgetHistory, dailyBudget, projectBudget } from '@/domain/budgets';
import { monthlyBudgetSummary } from '@/domain/healthReport';
import { occurrencesBetween, occurrencesThrough } from '@/domain/recurring';
import { periodSummary } from '@/domain/reports';
import type { Budget } from '@/domain/types';

const prefs = { weekStartsOn: 1, monthStartDay: 15 } as const;
const today = '2024-03-07';

it('reconciles all 720 orderings with reports across a leap day, currencies and overlapping periods', () => {
  const book = new Book();
  const limits: Budget[] = [];
  const currencies = ['USD', 'JPY', 'KWD'];
  const categoryId = 'sys-dining';
  for (const [i, currencyCode] of currencies.entries()) {
    const accountId = book.account(currencyCode, 'checking', 300_000, { currencyCode, openingDate: '2024-01-01' }).id;
    for (const [date, amount] of [['2024-02-14', 850], ['2024-02-15', 500], ['2024-02-29', 600], ['2024-03-06', 250]] as const) {
      book.entry({ type: 'expense', accountId, categoryId, amountMinor: amount * (i + 1), date });
    }
    const limit: Budget = { id: currencyCode, categoryId, period: 'monthly', currencyCode, createdAt: NOW, updatedAt: NOW,
      amounts: [{ effectiveFrom: '2024-01-01', amountMinor: 1200 }] };
    limits.push(limit, { ...limit, id: currencyCode + '-day', period: 'custom', startDate: '2024-02-29', endDate: '2024-02-29' });
  }
  const context = { state: book.state, recurring: [] };
  let orders = 0;
  function visit(list: Budget[], remaining: Budget[]) {
    if (remaining.length) {
      remaining.forEach((b, i) => visit([...list, b], remaining.filter((_, j) => i !== j)));
      return;
    }
    const currency = currencies[orders++ % currencies.length]!;
    const result = budgetOverview(list, context, today, prefs, currency);
    const month = result.monthRows[0]!;
    const factor = currencies.indexOf(currency) + 1;
    expect(result.totals?.spentMinor).toBe(1350 * factor);
    expect(result.rows.find(p => p.budget.id === currency + '-day')?.spentMinor).toBe(600 * factor);
    expect(month.spentMinor).toBe(periodSummary(book.state, month.period, currency).spending);
    expect(monthlyBudgetSummary(book.state, list, month.period, currency).urgent?.remainingMinor).toBe(1200 - 1350 * factor);
    expect(result.projections.get(currency)).toEqual(projectBudget(month, today, context));
    expect(result.history.find(x => x.b.id === currency)?.h).toEqual(budgetHistory(month.budget, book.state, today, prefs).slice(1));
  }
  visit([], limits);
  expect(orders).toBe(720);
});

it('daily discretionary amounts never spend reserved money, including final-day rounding', () => {
  for (let days = 1; days <= 31; days++) {
    for (let left = 0; left < 1000; left++) {
      const expected = Number(BigInt(Math.max(0, left - 127)) / BigInt(days));
      if (dailyBudget(left, 127, days) !== expected) throw Error(`Mismatch for ${left} over ${days} days`);
    }
  }
  expect(dailyBudget(100, 10, 0)).toBe(0);
});

it('matches enumerated schedules including month-end clamping and rule end dates', () => {
  for (const frequency of ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'] as const) {
    for (const startDate of ['1996-02-29', '2013-01-31', '2024-02-29', '2025-06-15']) {
      const rule = { frequency, startDate, endDate: '2024-04-30' };
      const expected = occurrencesThrough(rule, '2024-05-31', 2000).filter(date => date >= '2024-02-01');
      expect(occurrencesBetween(rule, '2024-02-01', '2024-05-31')).toEqual(expected);
    }
  }
});
