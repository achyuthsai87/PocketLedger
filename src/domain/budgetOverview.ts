import { addMinor } from './money';
import {
  budgetBillsDue, budgetHistory, budgetRows, budgetTotals, dailyBudget, daysLeft, elapsedShare,
  projectBudget, projectionContext, spendingLookup, unbudgetedSpending, type BudgetProgress, type ProjectionContext,
} from './budgets';
import type { ISODate, PeriodPrefs } from './dates';
import type { Budget } from './types';

/** Home and Budget share this precedence: actual overspend, committed bills, then estimated pace. */
export function assessBudget(p: BudgetProgress, today: ISODate, context: ProjectionContext) {
  const phase = today < p.period.start ? 'upcoming' : today > p.period.end ? 'ended' : 'active';
  const unpaid = phase === 'active' ? budgetBillsDue(p, context) : 0;
  // The projection already counts entries dated later, so only unconfirmed bills and linked pending payments are passed to it.
  const projection = phase === 'active' ? projectBudget(p, today, context, unpaid) : null;
  const bills = addMinor(unpaid, phase === 'active' ? Math.max(p.laterMinor, 0) : 0);
  const left = daysLeft(p.period, today);
  const shortfall = Math.max(0, addMinor(bills, -p.remainingMinor));
  const reason = phase !== 'active' ? phase
    : p.status === 'over' ? 'over'
    : shortfall > 0 ? 'bills'
    : projection?.willExceed ? 'pace'
    : p.status;
  return {
    ...p, reason, bills, projection, left, shortfall,
    atRisk: reason === 'bills' || reason === 'pace',
    dailyMinor: dailyBudget(p.remainingMinor, bills, left),
    elapsed: elapsedShare(p.period, today),
  } as const;
}

export type BudgetAssessment = ReturnType<typeof assessBudget>;

/** Derive cards, totals and history from the same read-only ledger snapshot. */
export function budgetOverview(budgets: readonly Budget[], { state, recurring }: ProjectionContext, today: ISODate, prefs: PeriodPrefs, currency: string) {
  const lookup = spendingLookup(state);
  const { rows: progress, monthlySpending } = budgetRows(budgets, state, today, prefs, lookup);
  const context = progress.some(p => p.period.start <= today && today <= p.period.end)
    ? projectionContext(state, recurring) : { state, recurring };
  const rows = progress.map(p => assessBudget(p, today, context));
  const upcoming = rows.filter(p => p.reason === 'upcoming');
  const ended = rows.filter(p => p.reason === 'ended');
  const needs = rows.filter(p => p.atRisk || p.reason === 'over' || p.reason === 'near');
  const fine = rows.filter(p => p.reason === 'ok');
  const monthly = rows.filter(p => p.budget.period === 'monthly');
  const monthRows = monthly.filter(p => !p.budget.rules && p.budget.currencyCode === currency);
  const risky = monthRows.filter(p => p.atRisk);
  const due = new Map(monthRows.map(p => [p.budget.id, p.bills]));
  const totals = budgetTotals(monthRows, currency, today, due);
  const unbudgeted = unbudgetedSpending(monthlySpending.get(currency) ?? new Map(), monthRows.map(p => p.budget), currency,state.categories);
  const history = monthly.map(({ budget: b }) => ({ b, h: budgetHistory(b, state, today, prefs, 6, lookup).slice(1) }))
    .filter(item => item.h.length);
  return { rows, upcoming, ended, risky, needs, fine, monthRows, totals, unbudgeted, history };
}
