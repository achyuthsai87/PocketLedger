import { budgetBillsDue, budgetHistory, budgetRows, budgetTotals, projectBudget, projectionContext, spendingLookup, unbudgetedSpending, type BudgetProgress, type ProjectionContext } from './budgets';
import type { ISODate, PeriodPrefs } from './dates';
import type { Budget } from './types';

/** Derive all budget cards and history from the same read-only ledger snapshot. */
export function budgetOverview(budgets: readonly Budget[], { state, recurring }: ProjectionContext, today: ISODate, prefs: PeriodPrefs, currency: string) {
  const lookup = spendingLookup(state);
  const { rows, monthlySpending } = budgetRows(budgets, state, today, prefs, lookup);
  const active = (p: BudgetProgress) => p.period.start <= today && today <= p.period.end;
  const current = rows.filter(active);
  const context = current.length ? projectionContext(state, recurring) : { state, recurring };
  const due = new Map(current.map(p => [p.budget.id, budgetBillsDue(p, context)]));
  const projections = new Map(current.map(p => [p.budget.id, projectBudget(p, today, context, due.get(p.budget.id))]));
  const warning = (p: BudgetProgress) => !!projections.get(p.budget.id)?.willExceed || (due.get(p.budget.id) ?? 0) > p.remainingMinor;
  const needs = current.filter(p => p.status !== 'ok' || warning(p));
  const fine = current.filter(p => p.status === 'ok' && !warning(p));
  const monthly = current.filter(p => p.budget.period === 'monthly');
  const monthRows = monthly.filter(p => p.budget.currencyCode === currency);
  const totals = budgetTotals(monthRows, currency, today, due);
  const unbudgeted = unbudgetedSpending(monthlySpending.get(currency) ?? new Map(), monthRows.map(p => p.budget), currency);
  const history = monthly.map(({ budget: b }) => ({ b, h: budgetHistory(b, state, today, prefs, 6, lookup).slice(1) }))
    .filter(item => item.h.length);
  return { rows, active, warning, due, projections, needs, fine, monthRows, totals, unbudgeted, history };
}
