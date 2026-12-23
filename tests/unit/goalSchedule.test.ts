import { it, expect } from 'vitest';
import { Book, NOW } from '../helpers';
import { goalSchedule, projection, slots } from '@/domain/goalSchedule';
import { sinkingFunds } from '@/domain/planning';
import { DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { cashReserves } from '@/domain/safeToSpend';
import type { Goal, GoalContribution } from '@/domain/types';

const start = '2026-01-01';
const goal: Goal = { id: 'g', name: 'Trip', currencyCode: 'USD', targetMinor: 120000, targetDate: '2026-07-01',
  createdAt: NOW, updatedAt: NOW, isArchived: false, savingsPlan: { start, frequency: 'monthly', priority: 'normal', paused: false, reserve: true } };
const c = (amountMinor: number, date = start): GoalContribution => ({ goalId: 'g', id: date, amountMinor, date, createdAt: NOW });

it('applies a partial deposit once and ignores future entries', () => {
  const p = goalSchedule(goal, [c(10000), c(50000, '2026-02-10')], '2026-01-14')!;
  expect(p.nextAmount).toBe(10000);
  expect(p.dueThrough('2026-02-01')).toBe(10000);
  expect(p.dueThrough('2026-03-01')).toBe(30000);
  expect(p.dueThrough('2026-07-01')).toBe(110000);
  const legacy = { ...goal, savingsPlan: undefined };
  expect(sinkingFunds([legacy], [c(10000)], 'USD', start, DEFAULT_PERIOD_PREFS).totalStillMinor).toBe(10000);
});
it('keeps monthly anchors and counts actual calendar intervals', () => {
  expect(projection('2028-01-31', 'monthly', 101, 100)).toBe('2028-03-31');
  expect(slots('2028-01-31', '2028-02-29', 'monthly')).toBe(1);
  expect(slots('2028-01-01', '2029-01-01', 'daily')).toBe(366);
  expect(slots(start, '2027-01-01', 'weekly')).toBe(52);
  expect(slots(start, '2027-01-01', 'biweekly')).toBe(26);
  expect(slots(start, '2027-01-01', 'quarterly')).toBe(4);
});
it('rebalances missed contributions, pauses and caps the last payment', () => {
  expect(goalSchedule(goal, [], '2026-02-02')).toMatchObject({ nextAmount: 24000, status: 'Behind' });
  expect(goalSchedule({ ...goal, savingsPlan: { ...goal.savingsPlan!, paused: true } }, [], start)).toBeNull();
  const p = goalSchedule({ ...goal, targetMinor: 10001, targetDate: '2026-04-01' }, [], start)!;
  expect(p.unit).toBe(3334);
  expect(p.dueThrough('2026-04-01') - p.dueThrough('2026-03-01')).toBe(3333);
  expect(goalSchedule({ ...goal, targetDate: start }, [], start)?.nextAmount).toBe(120000);
});
it('funds the current installment immediately and counts it only once through payday', () => {
  const b = new Book();
  const id = b.account('Cash', 'checking', 500000).id;
  const input = { state: b.state, contributions: [c(10000)], currency: 'USD', goals: [{ ...goal, accountId: id }],
    recurring: [], budgets: [], leadDays: 5, prefs: DEFAULT_PERIOD_PREFS, today: start };
  const reserve = (end: string) => cashReserves(input, end).lines.find(l => l.key === 'goals')?.amountMinor;
  expect(reserve('2026-01-31')).toBe(20000);
  expect(reserve('2026-03-01')).toBe(40000);
  const unlinked = { ...input, goals: [goal], contributions: [] };
  const amount = (args: Parameters<typeof cashReserves>[0]) =>
    cashReserves(args, start).lines.find(l => l.key === 'goals')?.amountMinor ?? 0;
  expect(amount(unlinked)).toBe(20000);
  expect(amount({ ...unlinked, contributions: [c(10000)] })).toBe(10000);
  expect(amount({ ...unlinked, contributions: [c(20000)] })).toBe(0);
  expect(amount({ ...unlinked, goals: [{ ...goal, savingsPlan: { ...goal.savingsPlan!, reserve: false } }] })).toBe(0);
  expect(reserve('2026-02-01')).toBe(20000);
});
it('shortens fixed plans when extra money is set aside', () => {
  const fixed = { ...goal, targetDate: null, savingsPlan: { ...goal.savingsPlan!, fixedMinor: 20000 } };
  expect(goalSchedule(fixed, [c(40000)], start)).toMatchObject({
    target: '2026-06-01', next: '2026-03-01', nextAmount: 20000,
  });
});

it('anchors selected dates without drifting after February', () => {
  const monthly = { monthDay: 31 };
  expect(projection('2028-02-01', 'monthly', 200, 100, monthly)).toBe('2028-03-31');
  expect(slots('2028-02-01', '2028-03-30', 'monthly', monthly)).toBe(1);
  const quarterly = { firstMonth: 2, monthDay: 31 };
  expect(projection('2027-10-15', 'quarterly', 200, 100, quarterly)).toBe('2028-05-31');
  expect(slots('2027-10-15', '2028-02-29', 'quarterly', quarterly)).toBe(1);
  expect(projection(start, 'weekly', 200, 100, { weekday: 0 })).toBe('2026-01-11');
  expect(projection(start, 'biweekly', 200, 100, { weekday: 5 })).toBe('2026-01-16');
});

it('uses the selected weekday for both reserves and payment dates', () => {
  const g = { ...goal, targetDate: '2026-01-30', savingsPlan: { ...goal.savingsPlan!, frequency: 'biweekly' as const, weekday: 5 } };
  const p = goalSchedule(g, [], start)!;
  expect(p.next).toBe('2026-01-02');
  expect(p.nextAmount).toBe(40000);
  expect(p.dueThrough('2026-01-16')).toBe(80000);
});
