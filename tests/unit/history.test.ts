import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { lastMonths } from '@/domain/dates';
import { wealthHistory } from '@/domain/history';

const today = '2026-12-14';

describe('wealth history', () => {
  it('reports month-end net worth, assets and debt, using today for the current month', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000, { openingDate: '2026-09-01' });
    const card = b.account('Visa', 'credit_card', -20_000, { openingDate: '2026-09-01' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 5_000, date: '2026-10-10', categoryId: 'sys-groceries', status: 'posted' });
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 30_000, date: '2026-11-15', categoryId: 'sys-salary', status: 'posted' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 7_000, date: '2026-12-12', categoryId: 'sys-groceries', status: 'posted' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 9_999, date: '2026-12-13', categoryId: 'sys-groceries', status: 'pending' });
    const h = wealthHistory(b.state, lastMonths(4, today), 'USD', today);
    expect(h.map((p) => p.netWorth)).toEqual([80_000, 75_000, 105_000, 98_000]);
    expect(h.map((p) => p.liabilities)).toEqual([20_000, 25_000, 25_000, 25_000]);
    expect(h[3]?.assets).toBe(123_000);
    expect(h[3]?.asOf).toBe(today);
    expect(h[0]?.asOf).toBe('2026-09-30');
  });

  it('does not invent history before an account existed, and keeps currencies apart', () => {
    const b = new Book();
    b.account('Old', 'checking', 50_000, { openingDate: '2026-01-01' });
    b.account('New', 'savings', 70_000, { openingDate: '2026-11-20' });
    b.account('Euro', 'checking', 9_900, { openingDate: '2026-01-01', currencyCode: 'EUR' });
    const h = wealthHistory(b.state, lastMonths(3, today), 'USD', today);
    expect(h.map((p) => p.netWorth)).toEqual([50_000, 120_000, 120_000]);
    expect(wealthHistory(b.state, lastMonths(1, today), 'EUR', today)[0]?.netWorth).toBe(9_900);
    expect(wealthHistory(b.state, lastMonths(1, today), 'GBP', today)).toEqual([]);
  });

  it('starts when the first account opened, not with zeros before it', () => {
    const b = new Book();
    b.account('Checking', 'checking', 50_000, { openingDate: '2026-10-15' });
    const h = wealthHistory(b.state, lastMonths(12, today), 'USD', today);
    expect(h.map((p) => p.period.start)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
    expect(h.map((p) => p.netWorth)).toEqual([50_000, 50_000, 50_000]);
  });

  it('starts a debt history with the first debt, even when other accounts are older', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000, { openingDate: '2026-01-01' });
    const card = b.account('Visa', 'credit_card', -840_805, { openingDate: '2026-10-03' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 30_000, date: '2026-11-10', categoryId: 'sys-groceries', status: 'posted' });
    const all = wealthHistory(b.state, lastMonths(12, today), 'USD', today);
    expect(all).toHaveLength(12);
    const owed = wealthHistory(b.state, lastMonths(12, today), 'USD', today, { of: 'debts' });
    expect(owed.map((p) => p.period.start)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
    expect(owed.map((p) => p.liabilities)).toEqual([840_805, 870_805, 870_805]);
  });
});

describe('reporting currencies and archived accounts', () => {
  it('keeps a currency whose only account is archived, and its history, in reports', async () => {
    const { reportCurrencies, categoryTotals } = await import('@/domain/reports');
    const { Book } = await import('../helpers');
    const b = new Book();
    const usd = b.account('Checking', 'checking', 100_000);
    const eur = b.account('Euro', 'checking', 50_000, { currencyCode: 'EUR' });
    b.entry({ type: 'expense', accountId: eur.id, amountMinor: 4_000, date: '2026-11-05', categoryId: 'sys-dining' });
    eur.isArchived = true;
    expect(reportCurrencies(b.state.accounts, 'USD')).toEqual(['USD', 'EUR']);
    expect(categoryTotals(b.state, { start: '2026-11-01', end: '2026-11-30' } as never, 'EUR', 'expense')).toEqual([{ categoryId: 'sys-dining', amountMinor: 4_000 }]);
    expect(usd.isArchived).toBe(false);
  });
});
