import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { categoryEvidence, comparisonWindow, periodInsights } from '@/domain/analytics';
import { monthlyReport } from '@/domain/healthReport';
import { savingsRateHistory } from '@/domain/planning';
import { DEFAULT_PERIOD_PREFS as prefs, periodContaining } from '@/domain/dates';

const today = '2026-12-10';
const month = periodContaining('month', today, prefs);

describe('analytics aligned reporting periods', () => {
  it('compares ten days with ten and ignores future, pending and foreign entries', () => {
    const b = new Book();
    const a = b.account('Checking', 'checking', 100000);
    const other = b.account('Euro', 'checking', 100000, { currencyCode: 'EUR' });
    const detail = { accountId: a.id, type: 'expense' as const, categoryId: 'sys-dining', amountMinor: 5000 };
    b.entry({ ...detail, date: '2026-11-02' });
    b.entry({ ...detail, date: '2026-11-20' });
    b.entry({ ...detail, date: today, amountMinor: 7000 });
    b.entry({ ...detail, date: today, status: 'pending' });
    b.entry({ ...detail, date: today, accountId: other.id });
    b.entry({ ...detail, date: '2026-12-28' });
    const r = periodInsights(b.state, month, today, 'USD', prefs);
    expect(r.before?.spending).toBe(5000);
    expect(r.summary.spending).toBe(7000);
    expect(r.moves[0]?.delta).toBe(2000);
    const report = monthlyReport(b.state, [], today, today, 'USD', prefs);
    expect(report.previous).toEqual(r.before);
    expect(report.summary).toEqual(r.summary);
    expect(savingsRateHistory(b.state, 'USD', today, prefs).at(-1)?.spendingMinor).toBe(7000);
  });

  it('ties a split and refund back to the right category without counting the other portion', () => {
    const b = new Book();
    const a = b.account('Checking', 'checking', 100000);
    const buy = b.entry({ type: 'expense', accountId: a.id, date: today, amountMinor: 6000, splits: [
      { categoryId: 'sys-groceries', amountMinor: 4000 }, { categoryId: 'sys-dining', amountMinor: 2000 },
    ] });
    b.entry({ type: 'refund', accountId: a.id, date: today, amountMinor: 1000, categoryId: 'sys-dining', refundOfId: buy.id });
    const r = periodInsights(b.state, month, today, 'USD', prefs);
    expect(r.before).toBeNull();
    expect(r.moves).toEqual([]);
    expect(categoryEvidence(b.state, r.current, 'USD', 'sys-dining').map(x => x.amount)).toEqual([2000, -1000]);
    expect(r.summary.spending).toBe(5000);
  });

  it('respects custom month starts and declines a comparison to a shorter prior month', () => {
    const custom = { ...prefs, monthStartDay: 25 };
    const r = comparisonWindow(periodContaining('month', today, custom), today, custom);
    expect(r.current.start).toBe('2026-11-25');
    expect(r.previous.end).toBe('2026-11-09');
    expect(comparisonWindow(periodContaining('month', '2026-03-30'), '2026-03-30', prefs).comparable).toBe(false);
  });
});

it('compares full calendar quarters across leap years and unequal month lengths',()=>{
  const q={kind:'custom' as const,start:'2024-01-01',end:'2024-03-31'};
  expect(comparisonWindow(q,'2024-04-01',prefs).previous).toEqual({kind:'custom',start:'2023-10-01',end:'2023-12-31'});
  expect(comparisonWindow(q,'2024-01-15',prefs).previous.end).toBe('2023-10-15');
});
