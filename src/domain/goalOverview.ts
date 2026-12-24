import type { ISODate, PeriodPrefs } from './dates';
import { goalRows, goalTotals } from './goals';
import { monthlyFunds } from './planning';
import type { Goal, GoalContribution } from './types';

const priority = { high: 0, normal: 1, low: 2 };

/** The list spans tracked currencies. The headline and monthly allocation cover only the selected currency. */
export function goalOverview(goals: readonly Goal[], contributions: readonly GoalContribution[], currency: string, today: ISODate, prefs: PeriodPrefs) {
  const all = goalRows(goals, contributions, today);
  const active = all.filter(p => !p.goal.isArchived).sort((a, b) =>
    priority[a.goal.savingsPlan?.priority ?? 'normal'] - priority[b.goal.savingsPlan?.priority ?? 'normal']);
  const home = active.filter(p => p.goal.currencyCode === currency);
  return {
    count: active.length,
    archived: all.filter(p => p.goal.isArchived),
    late: active.filter(p => p.overdue),
    going: active.filter(p => !p.overdue && !p.reached),
    reached: active.filter(p => p.reached),
    totals: goalTotals(home, currency),
    homeCount: home.length,
    homeLate: home.filter(p => p.overdue).length,
    monthly: monthlyFunds(all, currency, today, prefs),
  };
}
