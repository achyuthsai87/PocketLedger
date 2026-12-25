import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { merchantSummary } from '@/domain/purchases';
import { dayNet, listTotals, type ActivityItem } from '@/features/transactions/items';

describe('merchantSummary', () => {
  it('counts posted purchases at one merchant in the window, net of refunds, ignoring case', () => {
    const b = new Book();
    const accountId = b.account('Bank', 'checking', 500_000).id;
    const buy = (date: string, amountMinor: number, merchant: string, status: 'posted' | 'pending' = 'posted') =>
      b.entry({ type: 'expense', accountId, categoryId: 'sys-shopping', date, amountMinor, merchant, status });
    const first = buy('2026-12-02', 1_000, 'Cafe');
    buy('2026-12-05', 2_001, 'cafe ');
    buy('2026-12-06', 9_999, 'Other');
    buy('2026-11-30', 5_000, 'Cafe'); // before the window
    buy('2026-12-07', 7_000, 'Cafe', 'pending'); // not counted yet
    b.entry({ type: 'refund', accountId, categoryId: 'sys-shopping', date: '2026-12-08', amountMinor: 500, refundOfId: first.id });
    expect(merchantSummary(b.state, 'CAFE', 'USD', '2026-12-01', '2026-12-31')).toEqual({ count: 2, totalMinor: 2_501, averageMinor: 1_251 });
    expect(merchantSummary(b.state, 'Nowhere', 'USD', '2026-12-01', '2026-12-31')).toBeNull();
    expect(merchantSummary(b.state, '  ', 'USD', '2026-12-01', '2026-12-31')).toBeNull();
  });
});

const DAY = '2026-12-20';

describe('listTotals', () => {
  const item = (kind: ActivityItem['kind'], amountMinor: number, extra: Partial<ActivityItem> = {}) =>
    ({ kind, amountMinor, currency: 'USD', date: DAY, pending: false, extrasMinor: 0, movedMinor: 0, sign: '', ...extra }) as ActivityItem;

  it('splits posted rows into spending net of refunds, money in and money moved', () => {
    expect(listTotals([item('expense', 5_000), item('refund', 1_000), item('income', 20_000), item('transfer', 3_000, { movedMinor: 3_000 }), item('payment', 2_000, { movedMinor: 2_000 }),
      item('expense', 9_000, { pending: true }), item('adjustment', 400), item('expense', 8_000, { date: '2026-12-21' })], DAY)).toEqual({ spentMinor: 4_000, inMinor: 20_000, movedMinor: 5_000, currency: 'USD' });
  });

  it('counts interest and fees paid with a transfer as spending, as Analytics does', () => {
    expect(listTotals([item('payment', 28_500, { extrasMinor: 4_830, movedMinor: 23_670 })], DAY)).toMatchObject({ spentMinor: 4_830, movedMinor: 23_670 });
  });

  it('returns null for an empty or mixed-currency list', () => {
    expect(listTotals([], DAY)).toBeNull();
    expect(listTotals([item('expense', 100), item('expense', 100, { currency: 'EUR' })], DAY)).toBeNull();
  });
});

describe('dayNet', () => {
  const item = (kind: ActivityItem['kind'], amountMinor: number, extra: Partial<ActivityItem> = {}) =>
    ({ kind, amountMinor, currency: 'USD', date: DAY, pending: false, extrasMinor: 0, movedMinor: 0, sign: kind === 'income' || kind === 'refund' ? '+' : kind === 'expense' ? '−' : '', ...extra }) as ActivityItem;

  it('takes interest and fees paid with a transfer off the day, as the period totals do', () => {
    const day = [item('income', 182_000), item('payment', 28_500, { extrasMinor: 4_830, movedMinor: 23_670 })];
    expect(dayNet(day)).toEqual({ amountMinor: 182_000 - 4_830, currency: 'USD' });
    const t = listTotals(day, DAY)!;
    expect(dayNet(day)!.amountMinor).toBe(t.inMinor - t.spentMinor);
  });

  it('leaves out pure moves, pending rows and adjustments', () => {
    expect(dayNet([item('transfer', 3_000, { movedMinor: 3_000 }), item('expense', 9_000, { pending: true }), item('adjustment', 400)])).toBeNull();
    expect(dayNet([item('expense', 500), item('transfer', 3_000, { movedMinor: 3_000, currency: 'EUR' })])).toEqual({ amountMinor: -500, currency: 'USD' });
  });
});
