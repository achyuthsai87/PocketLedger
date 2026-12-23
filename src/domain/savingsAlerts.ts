import { advance, goalSchedule, slots, validPlan } from './goalSchedule';
import { formatMoney } from './money';
import type { PlanState } from './types';

export type SavingsData = Pick<PlanState, 'goals' | 'contributions'>;

export function savingsAlerts({ goals, contributions }: SavingsData, date: string, locale?: string) {
  return goals.flatMap(goal => {
    const p = goal.savingsPlan;
    if (!p || p.paused || goal.isArchived || date < p.start || !validPlan(p)) return [];
    const n = slots(p.start, date, p.frequency, p);
    if (date !== goal.targetDate && (!n || advance(p.start, p.frequency, n, p) !== date)) return [];
    const plan = goalSchedule(goal, contributions, date);
    if (!plan || plan.next !== date || plan.nextAmount <= 0) return [];
    const money = (amount: number) => formatMoney(amount, goal.currencyCode, locale);
    return [{
      id: 'save-' + goal.id,
      title: `Save ${money(plan.nextAmount)} toward ${goal.name} · ${money(goal.targetMinor - plan.remaining)} saved · ${money(plan.remaining)} remaining`,
    }];
  });
}
