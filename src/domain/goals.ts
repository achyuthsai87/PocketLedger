import { goalSchedule, validPlan } from './goalSchedule';
import { diffDays, isISODate, parts, type ISODate } from './dates';
import { addMinor, isMinor, isSupportedCurrency } from './money';
import { ACCOUNT_TYPES, type Account, type Goal, type GoalContribution } from './types';

/**
 * Savings goals are allocations: labels on money already in your accounts.
 * Setting money aside for a goal is not spending and taking it back is not
 * income, so goals can never change a balance, income, spending or net
 * worth. When real money also moves (say, checking to savings), that is an
 * ordinary transfer in the journal, linked to the contribution for reference.
 */

/** Saved so far. With `asOf`, contributions dated later aren't counted yet. */
export function goalSaved(goalId: string, contributions: readonly GoalContribution[], asOf?: ISODate): number {
  let s = 0;
  for (const c of contributions) if (c.goalId === goalId && (!asOf || c.date <= asOf)) s = addMinor(s, c.amountMinor);
  return s;
}

/** Whole months from today to the target date, at least 1 while the date is ahead. */
export function monthsUntil(today: ISODate, target: ISODate): number {
  if (target < today) return 0;
  const a = parts(today);
  const b = parts(target);
  const months = (b.y - a.y) * 12 + (b.m - a.m) + (b.d >= a.d ? 0 : -1);
  return Math.max(1, months);
}

export interface GoalProgress {
  goal: Goal;
  savedMinor: number;
  remainingMinor: number;
  /** saved / target, capped at 0 below. */
  ratio: number;
  reached: boolean;
  /** Target date passed without reaching the target. */
  overdue: boolean;
  daysLeft: number | null;
  /** Estimate: what to set aside each month to reach the target on time. */
  perMonthMinor: number | null;
}

export function goalProgress(goal: Goal, contributions: readonly GoalContribution[], today: ISODate): GoalProgress {
  return progressFor(goal, contributions, today, goalSchedule(goal, contributions, today));
}

function progressFor(goal: Goal, contributions: readonly GoalContribution[], today: ISODate, plan: ReturnType<typeof goalSchedule>): GoalProgress {
  const savedMinor = goalSaved(goal.id, contributions, today);
  const remainingMinor = Math.max(goal.targetMinor - savedMinor, 0);
  const reached = savedMinor >= goal.targetMinor;
  const target = plan?.target ?? goal.targetDate ?? null;
  const overdue = !!target && !reached && target < today;
  let perMonthMinor: number | null = null;
  if (target && !reached && !overdue && !goal.savingsPlan?.paused) perMonthMinor = Math.ceil(remainingMinor / monthsUntil(today, target));
  return {
    goal, savedMinor, remainingMinor, reached, overdue,
    ratio: goal.targetMinor > 0 ? Math.max(savedMinor, 0) / goal.targetMinor : 0,
    daysLeft: target ? Math.max(diffDays(today, target), 0) : null,
    perMonthMinor,
  };
}

// Group contributions once and compute each schedule once for a multi-goal view.
export function goalRows(goals: readonly Goal[], contributions: readonly GoalContribution[], today: ISODate) {
  const byGoal = new Map<string, GoalContribution[]>();
  for (const entry of contributions) {
    const group = byGoal.get(entry.goalId);
    if (group) group.push(entry);
    else byGoal.set(entry.goalId, [entry]);
  }
  return goals.map(goal => {
    const entries = byGoal.get(goal.id) ?? [];
    const plan = goalSchedule(goal, entries, today);
    return { ...progressFor(goal, entries, today, plan), entries, plan, deadline: plan?.target ?? goal.targetDate };
  });
}

export type GoalRow = ReturnType<typeof goalRows>[number];

/** Money set aside for active goals, per account they're kept in. Archiving a goal frees its money. */
export function allocatedByAccount(goals: readonly Goal[], contributions: readonly GoalContribution[], asOf?: ISODate): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of goals) {
    if (!g.accountId || g.isArchived) continue;
    const saved = goalSaved(g.id, contributions, asOf);
    if (saved) out.set(g.accountId, addMinor(out.get(g.accountId) ?? 0, saved));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export interface GoalInput {
  savingsPlan?: Goal['savingsPlan'];
  opening?: { date: ISODate; amountMinor: number };
  name: string;
  targetMinor: number;
  currencyCode: string;
  targetDate?: ISODate | null;
  description?: string | null;
  accountId?: string | null;
}

export function validateGoal(g: GoalInput, accounts: readonly Account[]): Record<string, string> {
  const e: Record<string, string> = {};
  const name = g.name?.trim() ?? '';
  if (!name) e.name = 'Give the goal a name.';
  else if (name.length > 60) e.name = 'Keep the name under 60 characters.';
  if (!isMinor(g.targetMinor) || g.targetMinor <= 0) e.targetMinor = 'Enter a target above zero.';
  if (!isSupportedCurrency(g.currencyCode)) e.currencyCode = 'Choose a supported currency.';
  if (g.savingsPlan !== undefined && (!g.savingsPlan || !validPlan(g.savingsPlan))) e.targetDate = 'Check your savings plan.';
  if (g.opening && (!isISODate(g.opening.date) || !isMinor(g.opening.amountMinor) || g.opening.amountMinor <= 0 || g.opening.amountMinor > g.targetMinor)) e.opening = 'Enter savings between zero and the target.';
  if (g.targetDate && !isISODate(g.targetDate)) e.targetDate = 'Choose a valid date.';
  if (g.description && g.description.trim().length > 300) e.description = 'Keep the description under 300 characters.';
  if (g.accountId) {
    const a = accounts.find((x) => x.id === g.accountId);
    if (!a) e.accountId = 'That account wasn’t found.';
    else if (ACCOUNT_TYPES[a.accountType].liability) e.accountId = 'Keep goal money in a bank, cash or investment account, not a card or loan.';
    else if (a.currencyCode !== g.currencyCode) e.accountId = `That account is in ${a.currencyCode}; the goal is in ${g.currencyCode}.`;
  }
  return e;
}

export interface ContributionInput {
  goalId: string;
  date: ISODate;
  /** Positive to set money aside, negative to take it back. */
  amountMinor: number;
  note?: string | null;
}

export function validateContribution(c: ContributionInput, goal: Goal | undefined, contributions: readonly GoalContribution[]): Record<string, string> {
  const e: Record<string, string> = {};
  if (!goal) e.goalId = 'That goal wasn’t found.';
  if (!isMinor(c.amountMinor) || c.amountMinor === 0) e.amountMinor = 'Enter an amount above zero.';
  if (!isISODate(c.date)) e.date = 'Choose a valid date.';
  if (goal && isMinor(c.amountMinor) && c.amountMinor < 0 && -c.amountMinor > goalSaved(goal.id, contributions)) e.amountMinor = 'You can’t take out more than is set aside for this goal.';
  if (c.note && c.note.trim().length > 120) e.note = 'Keep the note under 120 characters.';
  return e;
}

/** Money set aside across active goals in one currency, with each goal's part. */
export function goalTotals(progress: readonly GoalProgress[], currency: string): { savedMinor: number; targetMinor: number; parts: { goalId: string; name: string; savedMinor: number }[] } | null {
  const mine = progress.filter((p) => !p.goal.isArchived && p.goal.currencyCode === currency);
  if (!mine.length) return null;
  return {
    savedMinor: mine.reduce((s, p) => s + p.savedMinor, 0),
    targetMinor: mine.reduce((s, p) => s + p.goal.targetMinor, 0),
    parts: mine.filter((p) => p.savedMinor > 0).map((p) => ({ goalId: p.goal.id, name: p.goal.name, savedMinor: p.savedMinor })),
  };
}
