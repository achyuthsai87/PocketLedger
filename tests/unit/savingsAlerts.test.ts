import { expect, it, vi } from 'vitest';
import { NOW, Book } from '../helpers';
import { PocketLedgerDB } from '@/data/db';
import { currentSavingsAlert } from '@/morningWorker';
import { pushPlan } from '@/domain/pushSchedule';
import { savingsAlerts } from '@/domain/savingsAlerts';
import type { Goal } from '@/domain/types';
import type { Frequency } from '@/domain/goalSchedule';

const goal = (frequency: Frequency, start: string): Goal => ({
  name: 'Vacation', id: 'g', targetMinor: 200000, currencyCode: 'USD', targetDate: null,
  createdAt: NOW, updatedAt: NOW, isArchived: false,
  savingsPlan: { frequency, start, reserve: false, priority: 'normal', paused: false, fixedMinor: 15000 },
});

it.each([
  ['daily', '2028-02-28'], ['weekly', '2028-02-22'], ['biweekly', '2028-02-15'],
  ['monthly', '2028-01-31'], ['quarterly', '2027-11-30'],
] as const)('respects %s dates and skips fully funded installments', (frequency, start) => {
  const g = goal(frequency, start);
  const day = '2028-02-29';
  const c = { goalId: 'g', id: 'c', date: day, amountMinor: 5000, createdAt: NOW };
  const due = (amountMinor: number) => savingsAlerts({ goals: [g], contributions: [{ ...c, amountMinor }] }, day, 'en-US');
  expect(due(5000)[0]?.title).toBe('Save $100.00 toward Vacation · $50.00 saved · $1,950.00 remaining');
  expect(due(15000)).toEqual([]);
  expect(due(200000)).toEqual([]);
  expect(savingsAlerts({ goals: [g], contributions: [] }, start)).toEqual([]);
});

it('groups goals at 10 AM local time across DST, independent of daily checks', () => {
  const g = goal('weekly', '2026-03-01');
  const input = { state: new Book().state, recurring: [], today: '2026-03-02', leadDays: 5 };
  const { times } = pushPlan(input, 'America/Denver', Date.parse('2026-03-02T12:00Z'),
    { savings: { goals: [g, { ...g, id: 'b' }], contributions: [] } });
  expect(times).toEqual([8, 15, 22, 29].map(d => Date.UTC(2026, 2, d, 16)).concat(Date.UTC(2026, 3, 5, 16)));
});

it('rechecks saved amounts and skips paused and archived goals at delivery', async () => {
  const db = new PocketLedgerDB();
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const now = new Date('2026-03-08T16:00Z');
    vi.setSystemTime(now);
    await db.open();
    await db.settings.update('app', { onboarded: true, locale: 'en-US', timeZone: 'America/Denver' });
    const g = goal('weekly', '2026-03-01');
    await db.goals.put(g);
    expect(await currentSavingsAlert(now)).toContain('Save $150.00');
    await db.goals.put({ ...g, savingsPlan: { ...g.savingsPlan!, paused: true } });
    expect(await currentSavingsAlert(now)).toBe('');
    await db.goals.put({ ...g, isArchived: true });
    expect(await currentSavingsAlert(now)).toBe('');
    await db.goals.put(g);
    await db.goalContributions.put({ id: 'c', goalId: 'g', amountMinor: 15000, date: '2026-03-08', createdAt: NOW });
    expect(await currentSavingsAlert(now)).toBe('');
  } finally {
    vi.useRealTimers();
    await db.delete();
  }
});

it('uses the selected quarterly month and date for alerts', () => {
  const g = goal('quarterly', '2027-10-15');
  g.savingsPlan = { ...g.savingsPlan!, firstMonth: 2, monthDay: 31 };
  const data = { goals: [g], contributions: [] };
  expect(savingsAlerts(data, '2028-01-15')).toHaveLength(0);
  expect(savingsAlerts(data, '2028-02-29')).toHaveLength(1);
  expect(savingsAlerts(data, '2028-05-31')).toHaveLength(1);
});
