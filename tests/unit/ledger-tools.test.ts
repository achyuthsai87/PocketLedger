import { convertMinor } from '@/app/rates';
import { expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { budgetOverview } from '@/domain/budgetOverview';
import { readCapture } from '@/domain/capture';
import { formatMoney } from '@/domain/money';
import type { Budget } from '@/domain/types';

it('preserves real fractional amounts when hiding trailing zeros', () => {
  expect(formatMoney(1201, 'USD', 'en-US', { minDigits: 0 })).toBe('$12.01');
  expect(formatMoney(1200, 'USD', 'en-US', { minDigits: 0 })).toBe('$12');
});
it('parses only suggested payment details', () => {
  expect(readCapture('Store\n2026-12-20\nSubtotal 32.00\nTotal 35.10')).toEqual({
    merchant: 'Store',
    date: '2026-12-20',
    amount: '35.10',
  });
  expect(readCapture('Paid INR 250.00 at Cafe on Monday')).toMatchObject({ merchant: 'Cafe', amount: '250.00' });
  expect(readCapture('Available balance USD 10.00').amount).toBe('');
});
it('tracks parent and child caps without adding the same budget twice', () => {
  const b = new Book();
  const a = b.account('Cash', 'cash', 100000);
  const main = b.state.categories.find((c) => c.id === 'sys-groceries')!;
  b.state.categories.push({
    ...main,
    id: 'bread',
    name: 'Bread',
    isSystem: false,
    systemKey: null,
    parentCategoryId: main.id,
  });
  const date = '2026-12-09';
  b.entry({ type: 'expense', categoryId: 'bread', date, amountMinor: 1500, accountId: a.id });
  b.entry({ type: 'expense', categoryId: main.id, date, amountMinor: 100, accountId: a.id });
  const limit = (categoryId: string, amountMinor: number): Budget => ({
    id: categoryId,
    categoryId,
    currencyCode: 'USD',
    period: 'monthly',
    amounts: [{ effectiveFrom: '2026-12-01', amountMinor }],
    createdAt: NOW,
    updatedAt: NOW,
  });
  const report = budgetOverview(
    [limit(main.id, 3000), limit('bread', 2000)],
    { state: b.state, recurring: [] },
    date,
    DEFAULT_PERIOD_PREFS,
    'USD',
  );
  expect(report.totals).toMatchObject({ amountMinor: 3000, spentMinor: 1600 });
  expect(report.monthRows.find((r) => r.budget.id === 'bread')?.spentMinor).toBe(1500);
});

it('converts estimates between currencies with different minor units', () => {
  expect(convertMinor(125, 'USD', 'JPY', 150)).toBe(188);
  expect(convertMinor(-125, 'USD', 'JPY', 150)).toBe(-188);
  expect(convertMinor(1000, 'JPY', 'USD', 0.0065)).toBe(650);
  expect(convertMinor(1000, 'JPY', 'USD', 0)).toBeNull();
});
