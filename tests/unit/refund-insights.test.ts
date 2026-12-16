import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { DEFAULT_PERIOD_PREFS, customPeriod } from '@/domain/dates';
import { describeInsight, spendingInsights } from '@/domain/spendingInsights';
import { possibleDuplicates } from '@/domain/leaks';
import { subscriptionCandidates } from '@/domain/subscriptions';
import { periodSummary } from '@/domain/reports';

const today = '2026-12-10';

function fixture() {
  const b = new Book();
  const accountId = b.account('Bank', 'checking', 500_000).id;
  const categoryId = 'sys-shopping';
  const buy = (date: string, amountMinor: number, merchant = 'Store') =>
    b.entry({ type: 'expense', accountId, categoryId, date, amountMinor, merchant });
  const refund = (refundOfId: string, date: string, amountMinor: number, status: 'posted' | 'pending' = 'posted') =>
    b.entry({ type: 'refund', accountId, categoryId, date, amountMinor, refundOfId, status });
  const insights = (monthStartDay = 1) => spendingInsights(b.state, [], today, 'USD', { ...DEFAULT_PERIOD_PREFS, monthStartDay }).insights;
  const repeats = (day = 1) => insights(day).find(i => i.kind === 'small_repeats' && i.merchant === 'Cafe');
  const comparison = () => insights().find(i => i.categoryId === categoryId)!;
  return { b, buy, refund, repeats, comparison };
}

const fmt = { categoryName: () => 'Shopping', money: (n: number) => '$' + n / 100 };

describe('linked refunds across reporting boundaries', () => {
  it('nets multiple refunds by purchase date, independently of the month start', () => {
    const { buy, refund, repeats } = fixture();
    for (let n = 0; n < 6; n++) buy('2026-10-20', 2_000);
    const first = buy('2026-11-11', 500, 'Cafe'); // inclusive day 30
    for (let n = 0; n < 4; n++) buy('2026-12-02', 500, 'Cafe');
    refund(first.id, '2026-12-01', 100);
    refund(first.id, today, 200);
    for (const day of [1, 15, 28]) expect(repeats(day)).toMatchObject({ count: 5, currentMinor: 2_200 });
    refund(first.id, today, 200);
    expect(repeats()).toBeUndefined();
  });

  it('removes reversed charges from the 90-day median', () => {
    const { buy, refund, repeats } = fixture();
    for (let n = 0; n < 6; n++) refund(buy('2026-10-20', 2_000).id, '2026-11-03', 2_000);
    for (let n = 0; n < 5; n++) buy('2026-12-02', 500, 'Cafe');
    expect(repeats()).toBeUndefined();
  });

  it('reports refunds by posting date and describes negative spending without percentages', () => {
    const { b, buy, refund, comparison } = fixture();
    buy('2026-11-04', 10_000);
    refund(buy('2026-11-28', 50_000).id, '2026-12-05', 30_000);
    buy(today, 10_000);
    const spending = (start: string, end: string) => periodSummary(b.state, customPeriod(start, end), 'USD').spending;
    expect(spending('2026-11-01', '2026-11-30')).toBe(60_000);
    expect(spending('2026-12-01', today)).toBe(-20_000);
    expect(spending('2026-11-11', today)).toBe(30_000);
    expect(comparison().change).toBeNull();
    const message = describeInsight(comparison(), fmt);
    expect(message).toMatch(/refunds.*\$200/i);
    expect(message).not.toContain('%');
  });

  it('distinguishes net refunds last month from zero spending', () => {
    const { buy, refund, comparison } = fixture();
    refund(buy('2026-10-28', 30_000).id, '2026-11-04', 30_000);
    buy(today, 10_000);
    expect(describeInsight(comparison(), fmt)).toMatch(/refunds.*\$300/i);
  });

  it('compares original charge amounts for duplicates until fully reversed', () => {
    const { b, buy, refund } = fixture();
    const check = () => possibleDuplicates(b.state, 'USD', today);
    const first = buy('2026-11-30', 1_500);
    buy('2026-12-01', 1_500);
    refund(first.id, today, 500);
    expect(check()).toHaveLength(1);
    refund(first.id, today, 1_000);
    expect(check()).toHaveLength(0);
  });

  it.each(['pending', 'future', 'void', 'deleted'] as const)('ignores a %s refund', mode => {
    const { b, buy, refund } = fixture();
    const first = buy('2026-11-30', 1_500);
    buy('2026-12-01', 1_500);
    const e = refund(first.id, mode === 'future' ? '2026-12-11' : today, 1_500, mode === 'pending' ? 'pending' : 'posted');
    if (mode === 'void') e.status = 'void';
    if (mode === 'deleted') e.deletedAt = '2026-12-10T12:00:00Z';
    expect(possibleDuplicates(b.state, 'USD', today)).toHaveLength(1);
  });

  it('shows observed net cost for refunded patterns and drops fully reversed series', () => {
    const { b, buy, refund } = fixture();
    const charges = ['2026-09-05', '2026-10-05', '2026-11-05'].map(date => buy(date, 1_000));
    const candidates = () => subscriptionCandidates(b.state, [], 'USD', today);
    expect(candidates()[0]?.yearlyMinor).toBe(12_000);
    refund(charges[0]!.id, today, 500);
    expect(candidates()[0]).toMatchObject({ yearlyMinor: null, netTotalMinor: 2_500, amountMinor: 1_000 });
    refund(charges[0]!.id, today, 500);
    for (const c of charges.slice(1)) refund(c.id, today, 1_000);
    expect(candidates()).toEqual([]);
  });
});
