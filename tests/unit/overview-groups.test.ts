import { expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { budgetOverview } from '@/domain/budgetOverview';
import { DEFAULT_PERIOD_PREFS as prefs } from '@/domain/dates';
import { goalOverview } from '@/domain/goalOverview';
import { sinkingFunds } from '@/domain/planning';
import type { Budget, Goal, GoalContribution, RecurringRule } from '@/domain/types';

const today = '2026-12-10';

it('keeps inactive periods and other currencies out of the headline and gives actual spending priority over bills', () => {
  const b = new Book();
  const accountId = b.account('Cash', 'checking', 50_000).id;
  const categoryId = 'sys-dining';
  b.entry({ type: 'expense', accountId, categoryId, amountMinor: 2000, date: today });
  const bill: RecurringRule = {
    id: 'bill', kind: 'expense', name: 'Lunch', amountMinor: 4000, accountId, categoryId,
    frequency: 'monthly', startDate: '2026-12-12', handled: [], isPaused: false, createdAt: NOW, updatedAt: NOW,
  };
  const limit = (id: string, amountMinor: number, overrides: Partial<Budget> = {}): Budget => ({
    id, categoryId, currencyCode: 'USD', period: 'monthly', createdAt: NOW, updatedAt: NOW,
    amounts: [{ effectiveFrom: '2026-01-01', amountMinor }], ...overrides,
  });
  const result = budgetOverview([
    limit('over', 1000), limit('bills', 5000, { categoryId: null }),
    limit('eur', 1000, { currencyCode: 'EUR' }),
    limit('next', 1000, { period: 'custom', startDate: '2026-12-11', endDate: '2026-12-12' }),
    limit('past', 1000, { period: 'custom', startDate: '2026-12-01', endDate: '2026-12-09' }),
  ], { state: b.state, recurring: [bill] }, today, prefs, 'USD');
  expect(result.needs.map(p => p.reason)).toEqual(['over', 'bills']);
  expect(result.risky.map(p => p.budget.id)).toEqual(['bills']);
  expect(result.risky[0]).toMatchObject({ shortfall: 1000, dailyMinor: 0 });
  expect(result.fine.map(p => p.budget.id)).toEqual(['eur']);
  expect(result.upcoming.map(p => p.budget.id)).toEqual(['next']);
  expect(result.ended.map(p => p.budget.id)).toEqual(['past']);
  expect(result.totals).toMatchObject({ spentMinor: 2000, billsDue: 4000, perDayMinor: 0 });
});

it('reconciles Goals with Plan while keeping priority, archive status, dates and currency independent', () => {
  const goal = (id: string, extra: Partial<Goal> = {}): Goal => ({
    id, name: id, targetMinor: 5000, targetDate: '2027-02-10', currencyCode: 'USD',
    isArchived: false, createdAt: NOW, updatedAt: NOW, ...extra,
  });
  const goals = [
    goal('normal'), goal('done'), goal('old', { isArchived: true }),
    goal('late', { targetDate: '2026-12-01', currencyCode: 'EUR' }),
    goal('high', { savingsPlan: { priority: 'high', start: '2026-12-01', frequency: 'weekly', reserve: true, paused: false } }),
  ];
  const payment = (goalId: string, amountMinor: number, date = today): GoalContribution =>
    ({ goalId, id: goalId + date, amountMinor, date, createdAt: NOW });
  const entries = [payment('normal', 1000), payment('done', 5000), payment('old', 400), payment('late', 500),
    payment('high', 200), payment('normal', 300, '2026-12-11')];
  const result = goalOverview(goals, entries, 'USD', today, prefs);
  expect(result.going.map(p => p.goal.id)).toEqual(['high', 'normal']);
  expect(result.late.map(p => p.goal.id)).toEqual(['late']);
  expect(result.archived.map(p => p.goal.id)).toEqual(['old']);
  expect(result.reached.map(p => p.goal.id)).toEqual(['done']);
  expect(result).toMatchObject({ count: 4, homeLate: 0, homeCount: 3, totals: { savedMinor: 6200, targetMinor: 15000 } });
  expect(result.monthly).toEqual(sinkingFunds(goals, entries, 'USD', today, prefs));
  expect(goalOverview(goals, entries, 'EUR', today, prefs)).toMatchObject({ homeLate: 1, homeCount: 1, totals: { savedMinor: 500 } });
});
