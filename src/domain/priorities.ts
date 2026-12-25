import type { ISODate } from './dates';
import { diffDays } from './dates';
import { assessBudget } from './budgetOverview';
import type { BudgetProgress, ProjectionContext } from './budgets';
import type { GoalProgress } from './goals';
import type { SafeToSpend } from './safeToSpend';
import type { Insight } from './spendingInsights';

/**
 * The few things most worth attention now, from fixed rules (never AI).
 * Order: urgency first (overdue, short of money, due soon), then how much
 * money is involved. Only a handful are returned so the list stays calm.
 */

export type PriorityKind = 'overdue' | 'short' | 'due_soon' | 'budget_over' | 'budget_projected' | 'budget_near' | 'goal_behind' | 'spending_up';

export interface Priority {
  id: string;
  kind: PriorityKind;
  title: string;
  detail: string;
  /** Where to act. */
  href: string;
  urgency: number;
  amountMinor: number;
}

export interface PriorityInput {
  today: ISODate;
  currency: string;
  safe: SafeToSpend;
  /** Progress for this month's monthly budgets in this currency. */
  budgets: readonly (BudgetProgress & { name: string })[];
  goals: readonly GoalProgress[];
  /** Contributions made to each goal in the current month, by goal id. */
  contributedThisMonth: ReadonlyMap<string, number>;
  insights: readonly Insight[];
  /** What the budget forecast needs: the ledger and the recurring rules. */
  projection: ProjectionContext;
  leadDays: number;
  money: (minor: number, currency: string) => string;
  categoryName: (id: string) => string;
  limit?: number;
}

export function priorities(i: PriorityInput): Priority[] {
  const out: Priority[] = [];
  const m = (n: number) => i.money(n, i.currency);

  for (const c of i.safe.commitments) {
    if (c.kind === 'saving' || c.optional) continue;
    const days = diffDays(i.today, c.date);
    if (c.overdue) {
      out.push({ id: `overdue-${c.label}-${c.date}`, kind: 'overdue', urgency: 100, amountMinor: c.amountMinor ?? 0, title: `${c.label} is overdue`, detail: `Due ${c.date}${c.amountMinor !== null ? `, ${m(c.amountMinor)}` : ''}.`, href: c.accountId && c.kind !== 'bill' ? `/accounts/${c.accountId}` : '/recurring' });
    } else if (days <= i.leadDays) {
      out.push({ id: `soon-${c.label}-${c.date}`, kind: 'due_soon', urgency: 70 - Math.max(days, 0), amountMinor: c.amountMinor ?? 0, title: `${c.label} ${days === 0 ? 'is due today' : `is due in ${days} ${days === 1 ? 'day' : 'days'}`}`, detail: c.amountMinor !== null ? `${m(c.amountMinor)}${c.estimated ? ' (estimated from the usual due day)' : ''}.` : 'The amount isn’t recorded.', href: c.accountId && c.kind !== 'bill' ? `/accounts/${c.accountId}` : '/recurring' });
    }
  }

  if (i.safe.status === 'short') {
    out.push({ id: 'short', kind: 'short', urgency: 90, amountMinor: i.safe.shortfallMinor, title: 'Upcoming payments are more than the money available', detail: `You’re about ${m(i.safe.shortfallMinor)} short for what’s planned before ${i.safe.period.end}.`, href: '/' });
  }

  for (const b of i.budgets) {
    const { reason, shortfall: gap, projection: proj } = assessBudget(b, i.today, i.projection);
    if (reason === 'over') {
      out.push({ id: `over-${b.budget.id}`, kind: 'budget_over', urgency: 60, amountMinor: -b.remainingMinor, title: `${b.name} is over budget`, detail: `${m(-b.remainingMinor)} over its ${m(b.amountMinor)} limit.`, href: '/budget' });
      continue;
    }
    if (reason === 'bills') {
      out.push({ id: `proj-${b.budget.id}`, kind: 'budget_projected', urgency: 50, amountMinor: gap, title: `${b.name} has too little left for bills`, detail: `${b.laterMinor > 0 ? 'Payments still to come' : 'Unpaid bills'} exceed the remaining budget by ${m(gap)}.`, href: '/budget' });
      continue;
    }
    if (reason === 'pace' && proj) out.push({ id: `proj-${b.budget.id}`, kind: 'budget_projected', urgency: 50, amountMinor: proj.exceedByMinor, title: `${b.name} is on pace to go over`, detail: `Counting bills still due and your everyday pace, it ends near ${m(proj.projectedMinor)} against a ${m(b.amountMinor)} budget (an estimate).`, href: '/budget' });
    else if (reason === 'near') out.push({ id: `near-${b.budget.id}`, kind: 'budget_near', urgency: 40, amountMinor: Math.max(b.remainingMinor, 0), title: `${b.name} is close to its limit`, detail: `${m(Math.max(b.remainingMinor, 0))} left of ${m(b.amountMinor)}.`, href: '/budget' });
  }

  for (const g of i.goals) {
    if (g.reached || g.overdue || g.perMonthMinor === null || g.goal.isArchived || g.goal.currencyCode !== i.currency) continue;
    const done = i.contributedThisMonth.get(g.goal.id) ?? 0;
    if (done < g.perMonthMinor) out.push({ id: `goal-${g.goal.id}`, kind: 'goal_behind', urgency: 30, amountMinor: g.perMonthMinor - done, title: `${g.goal.name} needs ${m(g.perMonthMinor - done)} more this month`, detail: `Your plan calls for ${m(g.perMonthMinor)} this month toward your ${g.goal.targetDate} goal.`, href: '/budget' });
  }

  for (const s of i.insights) {
    if (s.kind !== 'increase' || !s.categoryId || s.change == null) continue;
    out.push({ id: `up-${s.categoryId}`, kind: 'spending_up', urgency: 20, amountMinor: s.currentMinor - (s.previousMinor ?? 0), title: `${i.categoryName(s.categoryId)} spending is up`, detail: `${Math.round(s.change * 100)}% more than the same days last month.`, href: '/analytics' });
  }

  out.sort((a, b) => b.urgency - a.urgency || b.amountMinor - a.amountMinor || a.id.localeCompare(b.id));
  return out.slice(0, i.limit ?? 4);
}
