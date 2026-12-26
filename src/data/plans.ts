import { validateBudget, withAmountFrom, type BudgetInput } from '@/domain/budgets';
import { nowISO, periodContaining, type ISODate, type PeriodPrefs } from '@/domain/dates';
import { validateContribution, validateGoal, type ContributionInput, type GoalInput } from '@/domain/goals';
import type { Budget, FilterSpec, Goal, GoalContribution, SavedFilter } from '@/domain/types';
import { buildTransfer, makeCtx, validateTransfer, ValidationError } from '@/domain/validation';
import type { PocketLedgerDB } from './db';
import { loadState } from './repo';

/**
 * Budgets, savings goals and saved filters. None of these write journal
 * lines, except the optional transfer recorded when a goal contribution
 * also moves real money, which goes through the same validation and
 * balance check as any other transfer, in the same database transaction.
 */

const newId = () => crypto.randomUUID();

function fail(fields: Record<string, string>): never {
  throw new ValidationError(fields);
}

/* ---------------- budgets ---------------- */

/**
 * Create or edit a budget. A monthly budget's new amount applies from the
 * current period on; earlier periods keep the amount they had. Category,
 * currency and monthly/custom can't change on an existing budget (create a
 * new one), so its history always describes the same thing.
 */
export async function saveBudget(db: PocketLedgerDB, input: BudgetInput, opts: { id?: string; today: ISODate; prefs: PeriodPrefs }): Promise<string> {
  return db.transaction('rw', db.budgets, db.categories, async () => {
    const existing = opts.id ? await db.budgets.get(opts.id) : undefined;
    if (opts.id && !existing) fail({ id: 'This budget no longer exists.' });
    const fixed: BudgetInput = existing
      ? { ...input, categoryId: existing.categoryId, currencyCode: existing.currencyCode, period: existing.period }
      : input;
    const errors = validateBudget(fixed, { categories: await db.categories.toArray(), budgets: await db.budgets.toArray() }, existing?.id);
    if (Object.keys(errors).length) fail(errors);
    const now = nowISO();
    const custom = fixed.period === 'custom';
    const from = custom ? (fixed.startDate as ISODate) : periodContaining('month', opts.today, opts.prefs).start;
    const amounts = custom || !existing ? [{ effectiveFrom: from, amountMinor: fixed.amountMinor }] : withAmountFrom(existing.amounts, from, fixed.amountMinor);
    const b: Budget = {
      id: existing?.id ?? newId(),
      ...(existing?.isSample === true ? { isSample: true } : {}),
      ...(fixed.rules ? {rules: fixed.rules} : {}),
      categoryId: fixed.categoryId,
      currencyCode: fixed.currencyCode,
      period: fixed.period,
      startDate: custom ? fixed.startDate ?? null : null,
      endDate: custom ? fixed.endDate ?? null : null,
      amounts,
      notes: fixed.notes?.trim() || null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await db.budgets.put(b);
    return b.id;
  });
}

export async function deleteBudget(db: PocketLedgerDB, id: string): Promise<void> {
  await db.budgets.delete(id);
}

/** The period a budget currently covers (exported for screens and tests). */

/* ---------------- goals ---------------- */

export async function saveGoal(db: PocketLedgerDB, input: GoalInput, id?: string): Promise<string> {
  return db.transaction('rw', db.goals, db.goalContributions, db.accounts, async () => {
    const existing = id ? await db.goals.get(id) : undefined;
    if (id && !existing) fail({ id: 'This goal no longer exists.' });
    const errors = validateGoal(input, await db.accounts.toArray());
    if (existing && existing.currencyCode !== input.currencyCode && (await db.goalContributions.where('goalId').equals(existing.id).count())) {
      errors.currencyCode = 'The currency can’t change once money is set aside.';
    }
    if (Object.keys(errors).length) fail(errors);
    const now = nowISO();
    const openingId = !existing && input.opening ? newId() : undefined;
    const g: Goal = {
      ...(input.savingsPlan ? { savingsPlan: { ...input.savingsPlan, ...(openingId ? { openingId } : {}) } } : {}),
      id: existing?.id ?? newId(),
      ...(existing?.isSample === true ? { isSample: true } : {}),
      name: input.name.trim(),
      targetMinor: input.targetMinor,
      currencyCode: input.currencyCode,
      targetDate: input.targetDate || null,
      description: input.description?.trim() || null,
      accountId: input.accountId || null,
      isArchived: existing?.isArchived ?? false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await db.goals.put(g);
    if (openingId && input.opening) {
      await db.goalContributions.add({ id: openingId, goalId: g.id, ...input.opening, note: 'Already saved', createdAt: now });
    }
    return g.id;
  });
}

export async function setGoalArchived(db: PocketLedgerDB, id: string, isArchived: boolean): Promise<void> {
  await db.goals.update(id, { isArchived, updatedAt: nowISO() });
}

/** Removes the goal and its allocations. Transfers recorded with them stay: that money really moved. */
export async function deleteGoal(db: PocketLedgerDB, id: string): Promise<void> {
  await db.transaction('rw', db.goals, db.goalContributions, async () => {
    await db.goalContributions.where('goalId').equals(id).delete();
    await db.goals.delete(id);
  });
}

export interface ContributionRequest extends ContributionInput {
  /**
   * Also move real money: from this account into the goal's account when
   * setting money aside, or from the goal's account back to it when taking
   * money out. Recorded as an ordinary transfer.
   */
  moveWithAccountId?: string | null;
}

export async function addContribution(db: PocketLedgerDB, req: ContributionRequest): Promise<string> {
  return db.transaction('rw', [db.goals, db.goalContributions, db.accounts, db.entries, db.postings, db.categories, db.statements], async () => {
    const goal = await db.goals.get(req.goalId);
    const existing = await db.goalContributions.where('goalId').equals(req.goalId).toArray();
    const errors = validateContribution(req, goal, existing);
    if (Object.keys(errors).length || !goal) fail(errors);
    const now = nowISO();
    let entryId: string | null = null;
    if (req.moveWithAccountId) {
      if (!goal.accountId) fail({ moveWithAccountId: 'Choose where this goal’s money is kept first (edit the goal).' });
      const ctx = makeCtx(await loadState(db));
      const into = req.amountMinor > 0;
      const draft = {
        fromAccountId: into ? req.moveWithAccountId : goal.accountId,
        toAccountId: into ? goal.accountId : req.moveWithAccountId,
        amountMinor: Math.abs(req.amountMinor),
        date: req.date,
        description: `${into ? 'To' : 'From'} goal: ${goal.name}`,
        notes: req.note ?? null,
      };
      const tErrors = validateTransfer(draft, ctx);
      const from = ctx.accounts.get(draft.fromAccountId);
      const to = ctx.accounts.get(draft.toAccountId);
      if (from && to && from.currencyCode !== to.currencyCode) tErrors.moveWithAccountId = 'Both accounts need the same currency to move money with a goal.';
      if (Object.keys(tErrors).length) fail({ moveWithAccountId: Object.values(tErrors)[0] as string });
      const { entry, postings } = buildTransfer(draft, ctx, { now, newId });
      await db.entries.add(entry);
      await db.postings.bulkAdd(postings);
      entryId = entry.id;
    }
    const c: GoalContribution = { id: newId(), goalId: goal.id, date: req.date, amountMinor: req.amountMinor, note: req.note?.trim() || null, entryId, createdAt: now };
    await db.goalContributions.add(c);
    return c.id;
  });
}

/** Removes an allocation only; a transfer recorded with it stays in your accounts. */
export async function deleteContribution(db: PocketLedgerDB, id: string): Promise<void> {
  await db.transaction('rw', db.goalContributions, async () => {
    const c = await db.goalContributions.get(id);
    if (!c) return;
    const others = (await db.goalContributions.where('goalId').equals(c.goalId).toArray()).filter((x) => x.id !== id);
    if (others.reduce((a, x) => a + x.amountMinor, 0) < 0) fail({ id: 'Removing this would leave less than nothing set aside. Remove the later withdrawal first.' });
    await db.goalContributions.delete(id);
  });
}

/* ---------------- saved filters ---------------- */

export async function saveFilter(db: PocketLedgerDB, name: string, spec: FilterSpec, id?: string): Promise<string> {
  const n = name.trim();
  if (!n) fail({ name: 'Give the filter a name.' });
  if (n.length > 40) fail({ name: 'Keep the name under 40 characters.' });
  return db.transaction('rw', db.savedFilters, async () => {
    const all = await db.savedFilters.toArray();
    if (all.some((f) => f.id !== id && f.name.toLowerCase() === n.toLowerCase())) fail({ name: 'You already have a filter with that name.' });
    const existing = id ? all.find((f) => f.id === id) : undefined;
    const now = nowISO();
    const f: SavedFilter = { id: existing?.id ?? newId(), name: n, spec: existing && !spec ? existing.spec : spec, sortOrder: existing?.sortOrder ?? all.length, createdAt: existing?.createdAt ?? now, updatedAt: now };
    await db.savedFilters.put(f);
    return f.id;
  });
}

export async function renameFilter(db: PocketLedgerDB, id: string, name: string): Promise<void> {
  const f = await db.savedFilters.get(id);
  if (!f) fail({ id: 'This filter no longer exists.' });
  await saveFilter(db, name, f.spec, id);
}

export async function deleteFilter(db: PocketLedgerDB, id: string): Promise<void> {
  await db.savedFilters.delete(id);
}
