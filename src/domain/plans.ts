import { validateBudget } from './budgets';
import { isISODate } from './dates';
import { validateGoal } from './goals';
import { isMinor } from './money';
import type { Account, Budget, Category, Goal, GoalContribution, SavedFilter } from './types';

export interface PlanData {
  budgets: Budget[];
  goals: Goal[];
  goalContributions: GoalContribution[];
  savedFilters: SavedFilter[];
}

/**
 * Checks budgets, goals and saved filters before a backup is imported.
 * Reports problems; never repairs anything.
 */
export function checkPlanIntegrity(p: PlanData, ledger: { accounts: readonly Account[]; categories: readonly Category[] }): string[] {
  const problems: string[] = [];
  const say = (m: string) => { if (problems.length < 50) problems.push(m); };
  const uniq = (name: string, rows: { id: string }[]) => {
    const seen = new Set<string>();
    for (const r of rows) {
      if (typeof r.id !== 'string' || !r.id) say(`${name}: a record has no id`);
      else if (seen.has(r.id)) say(`${name}: duplicate id ${r.id}`);
      seen.add(r.id);
    }
  };
  uniq('budgets', p.budgets);
  uniq('goals', p.goals);
  uniq('goal contributions', p.goalContributions);
  uniq('saved filters', p.savedFilters);

  for (const b of p.budgets) {
    if (!Array.isArray(b.amounts) || !b.amounts.length) { say(`budget ${b.id}: no amount`); continue; }
    for (const a of b.amounts) {
      if (!isISODate(a.effectiveFrom) || !isMinor(a.amountMinor) || a.amountMinor <= 0) say(`budget ${b.id}: an amount is invalid`);
    }
    const latest = b.amounts[b.amounts.length - 1] as { amountMinor: number };
    const errors = validateBudget(
      { categoryId: b.categoryId ?? null, currencyCode: b.currencyCode, period: b.period, amountMinor: latest.amountMinor, startDate: b.startDate ?? null, endDate: b.endDate ?? null, notes: b.notes ?? null },
      { categories: ledger.categories, budgets: p.budgets }, b.id,
    );
    for (const m of Object.values(errors)) say(`budget ${b.id}: ${m}`);
  }

  const goals = new Map(p.goals.map((g) => [g.id, g]));
  for (const g of p.goals) {
    for (const m of Object.values(validateGoal({ name: g.name, targetMinor: g.targetMinor, currencyCode: g.currencyCode, targetDate: g.targetDate ?? null, description: g.description ?? null, accountId: g.accountId ?? null }, ledger.accounts))) say(`goal ${g.id}: ${m}`);
  }
  const saved = new Map<string, number>();
  for (const c of p.goalContributions) {
    if (!goals.has(c.goalId)) say(`goal contribution ${c.id}: its goal is missing`);
    if (!isMinor(c.amountMinor) || c.amountMinor === 0) say(`goal contribution ${c.id}: invalid amount`);
    if (!isISODate(c.date)) say(`goal contribution ${c.id}: invalid date`);
    if (c.entryId != null && typeof c.entryId !== 'string') say(`goal contribution ${c.id}: invalid transfer link`);
    saved.set(c.goalId, (saved.get(c.goalId) ?? 0) + (isMinor(c.amountMinor) ? c.amountMinor : 0));
  }
  for (const [goalId, v] of saved) if (v < 0) say(`goal ${goalId}: more taken out than was set aside`);

  for (const f of p.savedFilters) {
    if (typeof f.name !== 'string' || !f.name.trim()) say(`saved filter ${f.id}: no name`);
    if (!f.spec || typeof f.spec !== 'object' || Array.isArray(f.spec)) say(`saved filter ${f.id}: invalid settings`);
  }
  return problems;
}
