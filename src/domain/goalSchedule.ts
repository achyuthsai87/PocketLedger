import { addDays, addMonths, dayOfWeek, diffDays, isISODate, parts } from './dates';
import { addMinor, isMinor } from './money';
import type { Goal, GoalContribution } from './types';

export const frequencies = {
  daily: 'Daily', weekly: 'Weekly', biweekly: 'Every two weeks', monthly: 'Monthly', quarterly: 'Quarterly',
};
export type Frequency = keyof typeof frequencies;
export type SavingsCalendar = { weekday?: number; monthDay?: number; firstMonth?: number };
export type SavingsPlan = SavingsCalendar & {
  start: string;
  frequency: Frequency;
  fixedMinor?: number;
  reserve: boolean;
  paused: boolean;
  priority: 'high' | 'normal' | 'low';
  openingId?: string;
};

export function validPlan(p: SavingsPlan) {
  const valid = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;
  return (p.weekday === undefined || (valid(p.weekday, 0, 6) && ['weekly', 'biweekly'].includes(p.frequency))) &&
    (p.monthDay === undefined || (valid(p.monthDay, 1, 31) && ['monthly', 'quarterly'].includes(p.frequency))) &&
    (p.firstMonth === undefined || (valid(p.firstMonth, 1, 12) && p.frequency === 'quarterly')) &&
    isISODate(p.start) && Object.hasOwn(frequencies, p.frequency) &&
    (p.fixedMinor === undefined || (isMinor(p.fixedMinor) && p.fixedMinor > 0)) &&
    typeof p.reserve === 'boolean' && typeof p.paused === 'boolean' &&
    ['high', 'normal', 'low'].includes(p.priority) && (p.openingId === undefined || typeof p.openingId === 'string');
}

// Without a selection preserve the original full interval before the first deposit.
export function advance(start: string, frequency: Frequency, count: number, calendar: SavingsCalendar = {}) {
  if (count === 0) return start;
  const { weekday, monthDay, firstMonth } = calendar;
  if (frequency === 'monthly' || frequency === 'quarterly') {
    const step = frequency === 'monthly' ? 1 : 3;
    let offset = step;
    if (firstMonth !== undefined || monthDay !== undefined) {
      offset = firstMonth === undefined ? 0 : (firstMonth - parts(start).m + 12) % 12;
      if (addMonths(start, offset, monthDay) <= start) offset += firstMonth === undefined ? 1 : 12;
    }
    return addMonths(start, offset + (count - 1) * step, monthDay);
  }
  const step = frequency === 'daily' ? 1 : frequency === 'weekly' ? 7 : 14;
  const first = weekday === undefined ? step : (weekday - dayOfWeek(start) + 7) % 7 || 7;
  return addDays(start, first + (count - 1) * step);
}

export function slots(start: string, end: string, frequency: Frequency, calendar: SavingsCalendar = {}) {
  if (end <= start) return 0;
  const first = advance(start, frequency, 1, calendar);
  if (first > end) return 0;
  if (frequency !== 'monthly' && frequency !== 'quarterly') {
    return 1 + Math.floor(diffDays(first, end) / (frequency === 'daily' ? 1 : frequency === 'weekly' ? 7 : 14));
  }
  const a = parts(first), b = parts(end);
  const n = 1 + Math.floor(((b.y - a.y) * 12 + b.m - a.m) / (frequency === 'monthly' ? 1 : 3));
  return advance(start, frequency, n, calendar) > end ? n - 1 : n;
}

export function projection(start: string, frequency: Frequency, remaining: number, fixed: number, calendar: SavingsCalendar = {}) {
  if (remaining <= 0) return start;
  if (fixed <= 0 || !isMinor(fixed)) return null;
  const count = Math.ceil(remaining / fixed);
  if (count > slots(start, '2999-12-31', frequency, calendar)) return null;
  return advance(start, frequency, count, calendar);
}

export function goalSchedule(g: Goal, entries: readonly GoalContribution[], today: string) {
  const plan = g.savingsPlan;
  if (!plan || g.isArchived || plan.paused || !validPlan(plan)) return null;
  const { start, frequency, fixedMinor } = plan;
  const elapsed = slots(start, addDays(today, -1), frequency, plan);
  const previous = advance(start, frequency, elapsed, plan);
  let opening = 0, paid = 0, baseline = 0;
  for (const c of entries) {
    if (c.goalId !== g.id || c.date > today) continue;
    if (c.id === plan.openingId || c.date < start) baseline = addMinor(baseline, c.amountMinor);
    if (c.id === plan.openingId || c.date < start || (elapsed > 0 && c.date <= previous)) opening = addMinor(opening, c.amountMinor);
    else paid = addMinor(paid, c.amountMinor);
  }
  const remaining = addMinor(g.targetMinor, -addMinor(opening, paid));
  if (remaining <= 0) return null;
  // Extra savings shorten a fixed plan once this installment is covered.
  const credit = fixedMinor ? Math.min(fixedMinor, Math.max(0, paid)) : Math.max(0, paid);
  const periods = fixedMinor ? elapsed + Math.ceil((remaining + credit) / fixedMinor) : 0;
  if (periods > slots(start, '2999-12-31', frequency, plan)) return null;
  const target = fixedMinor ? advance(start, frequency, periods, plan) : g.targetDate;
  if (!target || target < today) return null;
  const count = Math.max(1, slots(start, target, frequency, plan) - elapsed);
  const unit = fixedMinor ?? Math.ceil(Math.max(0, remaining + Math.max(0, paid)) / count);

  const dueThrough = (end: string) => {
    if (end < today) return 0;
    if (end >= target) return remaining;
    const n = Math.min(count, Math.max(0, slots(start, end, frequency, plan) - elapsed));
    return Math.min(remaining, Math.max(0, n * unit - credit));
  };
  const amount = Math.min(remaining, Math.max(0, unit - credit));
  const nextIndex = elapsed + Math.min(count, Math.floor(credit / Math.max(1, unit)) + 1);
  const date = advance(start, frequency, nextIndex, plan);
  const next = date > target ? target : date;
  const initial = Math.max(0, g.targetMinor - baseline);
  const original = fixedMinor ?? Math.ceil(initial / Math.max(1, slots(start, target, frequency, plan)));
  const expected = Math.min(initial, elapsed * original);
  const actual = opening + paid - baseline;
  const status = actual < expected ? 'Behind' : actual > expected ? 'Ahead' : 'On track';
  return { frequency, target, next, unit, amount, remaining, count, paid, dueThrough, status,
    nextAmount: dueThrough(next), days: diffDays(today, target) };
}
