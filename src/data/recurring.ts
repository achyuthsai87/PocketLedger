import { nowISO, type ISODate } from '@/domain/dates';
import { occurrencesThrough, validateRule, type RuleInput } from '@/domain/recurring';
import type { HandledOccurrence, RecurringRule } from '@/domain/types';
import { ValidationError } from '@/domain/validation';
import type { PocketLedgerDB } from './db';
import * as repo from './repo';

/**
 * Recurring rules. A rule never writes the journal by itself: confirming a
 * due date records one ordinary entry (through the same validation and
 * balance check as anything you add by hand), and marks that date handled,
 * both in one database transaction.
 */

const newId = () => crypto.randomUUID();
const fail = (fields: Record<string, string>): never => { throw new ValidationError(fields); };

export async function saveRule(db: PocketLedgerDB, input: RuleInput, opts: { id?: string; today: ISODate }): Promise<string> {
  return db.transaction('rw', db.recurring, db.accounts, db.categories, async () => {
    const existing = opts.id ? await db.recurring.get(opts.id) : undefined;
    if (opts.id && !existing) fail({ id: 'This rule no longer exists.' });
    // Editing keeps what's already been confirmed or skipped; the start date and kind of a used rule are fixed
    // so its past dates always mean the same thing.
    const fixed: RuleInput = existing && existing.handled.length ? { ...input, startDate: existing.startDate, frequency: existing.frequency, kind: existing.kind } : input;
    const errors = validateRule(fixed, { accounts: await db.accounts.toArray(), categories: await db.categories.toArray() }, opts.today);
    if (existing && existing.handled.length) delete errors.startDate;
    if (Object.keys(errors).length) fail(errors);
    const now = nowISO();
    const r: RecurringRule = {
      id: existing?.id ?? newId(),
      name: fixed.name.trim(),
      kind: fixed.kind,
      accountId: fixed.accountId,
      toAccountId: fixed.kind === 'transfer' ? fixed.toAccountId ?? null : null,
      amountMinor: fixed.amountMinor,
      categoryId: fixed.kind === 'transfer' ? null : fixed.categoryId ?? null,
      merchant: fixed.merchant?.trim() || null,
      frequency: fixed.frequency,
      startDate: fixed.startDate,
      endDate: fixed.endDate || null,
      isPaused: existing?.isPaused ?? false,
      isSubscription: fixed.kind === 'expense' ? !!fixed.isSubscription : false,
      handled: existing?.handled ?? [],
      ...(existing?.notMatched?.length ? { notMatched: existing.notMatched } : {}),
      notes: fixed.notes?.trim() || null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await db.recurring.put(r);
    return r.id;
  });
}

export async function setRulePaused(db: PocketLedgerDB, id: string, isPaused: boolean): Promise<void> {
  await db.recurring.update(id, { isPaused, updatedAt: nowISO() });
}

/** Removes the rule. Entries it created stay; they are ordinary transactions. */
export async function deleteRule(db: PocketLedgerDB, id: string): Promise<void> {
  await db.recurring.delete(id);
}

const journalTables = (db: PocketLedgerDB) => [db.recurring, db.accounts, db.entries, db.postings, db.categories, db.statements];

function openDate(rule: RecurringRule, date: ISODate): void {
  if (!occurrencesThrough(rule, date).includes(date)) fail({ date: 'That isn’t one of this rule’s due dates.' });
  if (rule.handled.some((h) => h.date === date)) fail({ date: 'That date has already been confirmed or skipped.' });
}

/**
 * Record one due date as a real entry. `amountMinor` lets you confirm a different amount
 * (a bill that came in higher); the rule keeps its usual amount.
 */
export async function confirmOccurrence(db: PocketLedgerDB, ruleId: string, date: ISODate, opts: { amountMinor?: number } = {}): Promise<string> {
  return db.transaction('rw', journalTables(db), async () => {
    const rule = await db.recurring.get(ruleId);
    if (!rule) return fail({ id: 'This rule no longer exists.' });
    openDate(rule, date);
    const amountMinor = opts.amountMinor ?? rule.amountMinor;
    const entryId = rule.kind === 'transfer'
      ? await repo.addTransfer(db, { fromAccountId: rule.accountId, toAccountId: rule.toAccountId as string, amountMinor, date, description: rule.name, notes: rule.notes ?? null })
      : await repo.addEntry(db, { type: rule.kind, accountId: rule.accountId, amountMinor, date, categoryId: rule.categoryId ?? null, merchant: rule.kind === 'expense' ? rule.merchant || rule.name : null, payer: rule.kind === 'income' ? rule.merchant || rule.name : null, description: rule.name, notes: rule.notes ?? null });
    const h: HandledOccurrence = { date, outcome: 'posted', entryId };
    await db.recurring.update(rule.id, { handled: [...rule.handled, h].sort((a, b) => (a.date < b.date ? -1 : 1)), updatedAt: nowISO() });
    return entryId;
  });
}

/** Mark a due date as not happening this time. Nothing is recorded in your accounts. */
export async function skipOccurrence(db: PocketLedgerDB, ruleId: string, date: ISODate): Promise<void> {
  await db.transaction('rw', db.recurring, async () => {
    const rule = await db.recurring.get(ruleId);
    if (!rule) return fail({ id: 'This rule no longer exists.' });
    openDate(rule, date);
    const h: HandledOccurrence = { date, outcome: 'skipped' };
    await db.recurring.update(rule.id, { handled: [...rule.handled, h].sort((a, b) => (a.date < b.date ? -1 : 1)), updatedAt: nowISO() });
  });
}

/** Undo a skip so the date comes back as due. A confirmed date can't be undone here: delete its transaction instead. */
export async function unskipOccurrence(db: PocketLedgerDB, ruleId: string, date: ISODate): Promise<void> {
  await db.transaction('rw', db.recurring, async () => {
    const rule = await db.recurring.get(ruleId);
    if (!rule) return;
    await db.recurring.update(rule.id, { handled: rule.handled.filter((h) => !(h.date === date && h.outcome === 'skipped')), updatedAt: nowISO() });
  });
}

/**
 * Yes, that entry is this bill: the due date is marked paid by the entry you already recorded.
 * Nothing new is written to your accounts.
 */
export async function linkOccurrence(db: PocketLedgerDB, ruleId: string, date: ISODate, entryId: string): Promise<void> {
  await db.transaction('rw', db.recurring, db.entries, async () => {
    const rule = await db.recurring.get(ruleId);
    if (!rule) return fail({ id: 'This bill no longer exists.' });
    openDate(rule, date);
    const entry = await db.entries.get(entryId);
    if (!entry || entry.deletedAt || entry.status === 'void') return fail({ entryId: 'That payment no longer exists.' });
    const all = await db.recurring.toArray();
    if (all.some((r) => r.handled.some((h) => h.entryId === entryId))) fail({ entryId: 'That payment is already linked to a bill.' });
    const h: HandledOccurrence = { date, outcome: 'posted', entryId };
    await db.recurring.update(rule.id, { handled: [...rule.handled, h].sort((a, b) => (a.date < b.date ? -1 : 1)), updatedAt: nowISO() });
  });
}

/** No, that entry is a different payment: both stay, and it isn't asked about again. */
export async function rejectMatch(db: PocketLedgerDB, ruleId: string, entryId: string): Promise<void> {
  await db.transaction('rw', db.recurring, async () => {
    const rule = await db.recurring.get(ruleId);
    if (!rule) return;
    const list = rule.notMatched ?? [];
    if (!list.includes(entryId)) await db.recurring.update(rule.id, { notMatched: [...list, entryId], updatedAt: nowISO() });
  });
}

/**
 * Yes, these monthly charges are a bill: a monthly rule is made from them (from the oldest charge, at the
 * latest amount) and each charge is linked to its month's due date, so nothing is recorded twice.
 */
export async function addBillFromCharges(db: PocketLedgerDB, s: { name: string; accountId: string; categoryId: string; amountMinor: number; charges: readonly { id: string; date: ISODate }[] }, today: ISODate): Promise<string> {
  const charges = [...s.charges].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!charges.length) return fail({ charges: 'Nothing to add.' });
  return db.transaction('rw', db.recurring, db.accounts, db.categories, db.entries, async () => {
    const name = s.name.trim().slice(0, 60);
    const id = await saveRule(db, { name, kind: 'expense', accountId: s.accountId, amountMinor: s.amountMinor, categoryId: s.categoryId, merchant: name, frequency: 'monthly', startDate: charges[0]!.date }, { today });
    const rule = (await db.recurring.get(id))!;
    const dates = occurrencesThrough(rule, today);
    const handled: HandledOccurrence[] = [];
    for (const c of charges) {
      const date = dates.find((d) => d.slice(0, 7) === c.date.slice(0, 7));
      const entry = await db.entries.get(c.id);
      if (date && entry && !entry.deletedAt && !handled.some((h) => h.date === date)) handled.push({ date, outcome: 'posted', entryId: c.id });
    }
    await db.recurring.update(id, { handled, updatedAt: nowISO() });
    return id;
  });
}
