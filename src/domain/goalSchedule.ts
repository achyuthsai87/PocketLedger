import { addDays, addMonths, diffDays, isISODate, parts } from './dates';
import { isMinor } from './money';
import type { Goal, GoalContribution } from './types';

export const frequencies = {
  daily: 'Daily', weekly: 'Weekly', biweekly: 'Every two weeks', monthly: 'Monthly', quarterly: 'Quarterly',
};
export type Frequency = keyof typeof frequencies;
export type SavingsPlan = {
  start: string;
  frequency: Frequency;
  fixedMinor?: number;
  reserve: boolean;
  paused: boolean;
  priority: 'high' | 'normal' | 'low';
  openingId?: string;
};

export function validPlan(p: SavingsPlan) {
  return isISODate(p.start) && Object.hasOwn(frequencies, p.frequency) &&
    (p.fixedMinor === undefined || (isMinor(p.fixedMinor) && p.fixedMinor > 0)) &&
    typeof p.reserve === 'boolean' && typeof p.paused === 'boolean' &&
    ['high', 'normal', 'low'].includes(p.priority) && (p.openingId === undefined || typeof p.openingId === 'string');
}

export function advance(start: string, frequency: Frequency, count: number) {
  if (frequency === 'monthly' || frequency === 'quarterly') return addMonths(start, count * (frequency === 'monthly' ? 1 : 3));
  return addDays(start, count * (frequency === 'daily' ? 1 : frequency === 'weekly' ? 7 : 14));
}

// Each payment falls one full interval after the anchor. Use the deadline
// itself for short plans. Always advance from the original day (Jan 31 → Feb 28 → Mar 31).
export function slots(start: string, end: string, frequency: Frequency) {
  if (end < start) return 0;
  if (frequency !== 'monthly' && frequency !== 'quarterly') {
    return Math.floor(diffDays(start, end) / (frequency === 'daily' ? 1 : frequency === 'weekly' ? 7 : 14));
  }
  const a = parts(start), b = parts(end);
  const n = Math.floor(((b.y - a.y) * 12 + b.m - a.m) / (frequency === 'monthly' ? 1 : 3));
  return advance(start, frequency, n) > end ? n - 1 : n;
}

export function projection(start: string, frequency: Frequency, remaining: number, fixed: number) {
  if (remaining <= 0) return start;
  if (fixed <= 0 || !isMinor(fixed)) return null;
  const count = Math.ceil(remaining / fixed);
  if (count > slots(start, '2999-12-31', frequency)) return null;
  return advance(start, frequency, count);
}

export function goalSchedule(g: Goal, entries: readonly GoalContribution[], today: string) {
  const plan = g.savingsPlan;
  if (!plan || g.isArchived || plan.paused || !validPlan(plan)) return null;
  const { start, frequency, fixedMinor } = plan;
  const elapsed = slots(start, addDays(today, -1), frequency);
  const previous = advance(start, frequency, elapsed);
  let opening = 0, paid = 0, baseline = 0;
  for (const c of entries) {
    if (c.goalId !== g.id || c.date > today) continue;
    if (c.id === plan.openingId || c.date < start) baseline += c.amountMinor;
    if (c.id === plan.openingId || c.date < start || (elapsed > 0 && c.date <= previous)) opening += c.amountMinor;
    else paid += c.amountMinor;
  }
  const remaining = g.targetMinor - opening - paid;
  if (remaining <= 0) return null;
  // Extra savings shorten a fixed plan once this installment is covered.
  const credit = fixedMinor ? Math.min(fixedMinor, Math.max(0, paid)) : Math.max(0, paid);
  const periods = fixedMinor ? elapsed + Math.ceil((remaining + credit) / fixedMinor) : 0;
  if (periods > slots(start, '2999-12-31', frequency)) return null;
  const target = fixedMinor ? advance(start, frequency, periods) : g.targetDate;
  if (!target || target < today) return null;
  const count = Math.max(1, slots(start, target, frequency) - elapsed);
  const unit = fixedMinor ?? Math.ceil(Math.max(0, remaining + Math.max(0, paid)) / count);

  const dueThrough = (end: string) => {
    if (end < today) return 0;
    if (end >= target) return remaining;
    const n = Math.min(count, Math.max(0, slots(start, end, frequency) - elapsed));
    return Math.min(remaining, Math.max(0, n * unit - credit));
  };
  const amount = Math.min(remaining, Math.max(0, unit - credit));
  const nextIndex = elapsed + Math.min(count, Math.floor(credit / Math.max(1, unit)) + 1);
  const date = advance(start, frequency, nextIndex);
  const next = date > target ? target : date;
  const initial = Math.max(0, g.targetMinor - baseline);
  const original = fixedMinor ?? Math.ceil(initial / Math.max(1, slots(start, target, frequency)));
  const expected = Math.min(initial, elapsed * original);
  const actual = opening + paid - baseline;
  const status = actual < expected ? 'Behind' : actual > expected ? 'Ahead' : 'On track';
  return { frequency, target, next, unit, amount, remaining, count, paid, dueThrough, status,
    nextAmount: dueThrough(next), days: diffDays(today, target) };
}
