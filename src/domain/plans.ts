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
export function checkPlanIntegrity(p: PlanData, ledger: { accounts: readonly Account[]; categories: readonly Category[]; entries?: readonly { id: string }[] }): string[] {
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
    const dates = new Set<string>();
    for (const a of b.amounts) {
      if (!a) { say(`budget ${b.id}: missing amount record`); continue; }
      if (dates.has(a.effectiveFrom)) say(`budget ${b.id}: duplicate effective date`);
      dates.add(a.effectiveFrom);
      if (!isISODate(a.effectiveFrom) || !isMinor(a.amountMinor) || a.amountMinor <= 0) say(`budget ${b.id}: an amount is invalid`);
    }
    const latest = b.amounts.at(-1);
    if (!latest) continue;
    const errors = validateBudget(
      { rules: b.rules, categoryId: b.categoryId ?? null, currencyCode: b.currencyCode, period: b.period, amountMinor: latest.amountMinor, startDate: b.startDate ?? null, endDate: b.endDate ?? null, notes: b.notes ?? null },
      { categories: ledger.categories, budgets: p.budgets }, b.id,
    );
    for (const m of Object.values(errors)) say(`budget ${b.id}: ${m}`);
  }

  const goals = new Map(p.goals.map((g) => [g.id, g]));
  for (const g of p.goals) {
    // Older versions let a goal's account change type or currency; only a missing account is damage.
    for (const [k, m] of Object.entries(validateGoal({ savingsPlan: g.savingsPlan, name: g.name, targetMinor: g.targetMinor, currencyCode: g.currencyCode, targetDate: g.targetDate ?? null, description: g.description ?? null, accountId: g.accountId ?? null }, ledger.accounts))) if (k !== 'accountId' || !ledger.accounts.some((a) => a.id === g.accountId)) say(`goal ${g.id}: ${m}`);
  }
  const entryIds = ledger.entries ? new Set(ledger.entries.map((e) => e.id)) : null;
  const saved = new Map<string, number>();
  for (const c of p.goalContributions) {
    if (!goals.has(c.goalId)) say(`goal contribution ${c.id}: its goal is missing`);
    if (!isMinor(c.amountMinor) || c.amountMinor === 0) say(`goal contribution ${c.id}: invalid amount`);
    if (!isISODate(c.date)) say(`goal contribution ${c.id}: invalid date`);
    if (c.entryId != null && typeof c.entryId !== 'string') say(`goal contribution ${c.id}: invalid transfer link`);
    // A link, when there is one, must point at a transaction that exists (in the trash counts: it can still come back).
    else if (c.entryId && entryIds && !entryIds.has(c.entryId)) say(`goal contribution ${c.id}: its transfer is missing`);
    saved.set(c.goalId, (saved.get(c.goalId) ?? 0) + (isMinor(c.amountMinor) ? c.amountMinor : 0));
  }
  for (const [goalId, v] of saved) if (v < 0) say(`goal ${goalId}: more taken out than was set aside`);

  for (const f of p.savedFilters) {
    if (typeof f.name !== 'string' || !f.name.trim()) say(`saved filter ${f.id}: no name`);
    if (!f.spec || typeof f.spec !== 'object' || Array.isArray(f.spec)) say(`saved filter ${f.id}: invalid settings`);
  }
  return problems;
}

/**
 * Contributions whose link points at a transaction that no longer exists (left by
 * older versions when sample data was removed). The link is cleared; the amount
 * and date are kept. Returns new records only when something changed.
 */
export function clearDanglingContributionLinks<T extends { entryId?: string | null }>(contributions: readonly T[], entries: readonly { id: string }[]): { list: T[]; cleared: number } {
  const ids = new Set(entries.map((e) => e.id));
  let cleared = 0;
  const list = contributions.map((c) => {
    if (c.entryId && !ids.has(c.entryId)) { cleared += 1; return { ...c, entryId: null }; }
    return c;
  });
  return { list, cleared };
}
