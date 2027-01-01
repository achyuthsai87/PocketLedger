import { readItem } from '@/domain/itemMemo';
import { validTracking } from '@/domain/tracking';
import { defaultCategories } from '@/domain/categories';
import { nowISO, todayIn, type ISODate } from '@/domain/dates';
import { accountBalance } from '@/domain/ledger';
import { isSupportedCurrency } from '@/domain/money';
import { statementCheck } from '@/domain/reconcile';
import { ACCOUNT_TYPES, type Account, type CardStatement, type Category, type CategoryType, type JournalEntry, type LedgerState, type Posting, type Settings } from '@/domain/types';
import {
  buildEntry, buildOpeningEntry, buildTransfer, makeCtx, validateAccountInput, validateEntry, validateRestore, validateStatement, validateTransfer, ValidationError,
  type AccountInput, type EntryDraft, type StatementInput, type TransferDraft,
} from '@/domain/validation';
import { defaultSettings, type PocketLedgerDB, type SettingsRow } from './db';
import { readCushions, readPaySchedule } from '@/domain/payday';

/**
 * Application use cases. Each one validates against the stored ledger and
 * writes inside a single IndexedDB transaction, so a journal entry and all
 * of its lines are saved together or not at all. Every entry is checked to
 * balance (debits = credits) before anything is written.
 */

const newId = () => crypto.randomUUID();

function fail(fields: Record<string, string>): never {
  throw new ValidationError(fields);
}

export async function loadState(db: PocketLedgerDB): Promise<LedgerState> {
  const [accounts, entries, postings, categories, statements] = await Promise.all([
    db.accounts.toArray(), db.entries.toArray(), db.postings.toArray(), db.categories.toArray(), db.statements.toArray(),
  ]);
  return { accounts, entries, postings, categories, statements };
}

const JOURNAL_TABLES = (db: PocketLedgerDB) => [db.accounts, db.entries, db.postings, db.categories, db.statements];

/** Replace an entry's lines in the same transaction as the entry itself. */
async function writeEntry(db: PocketLedgerDB, entry: JournalEntry, postings: Posting[]): Promise<void> {
  await db.entries.put(entry);
  await db.postings.where('entryId').equals(entry.id).delete();
  await db.postings.bulkAdd(postings);
}

/** Ids of entries (not opening balances) that have a line on this account. */
async function entriesOnAccount(db: PocketLedgerDB, accountId: string): Promise<JournalEntry[]> {
  const ids = [...new Set((await db.postings.where('ledgerId').equals(accountId).toArray()).filter((p) => p.ledgerKind === 'account').map((p) => p.entryId))];
  return (await db.entries.bulkGet(ids)).filter((e): e is JournalEntry => !!e);
}

/* ---------------- accounts ---------------- */

export async function createAccount(db: PocketLedgerDB, input: AccountInput, extra: Partial<Account> = {}): Promise<string> {
  const errors = validateAccountInput(input);
  if (Object.keys(errors).length) fail(errors);
  const now = nowISO();
  const id = newId();
  await db.transaction('rw', db.accounts, db.entries, db.postings, async () => {
    const count = await db.accounts.count();
    const account: Account = {
      id, name: input.name.trim(), accountType: input.accountType, currencyCode: input.currencyCode, openingDate: input.openingDate,
      savingsTier: input.savingsTier ?? null,
      institutionLabel: input.institutionLabel?.trim() || null, isArchived: false, sortOrder: count,
      debt: input.debt ?? null, createdAt: now, updatedAt: now, ...extra,
    };
    await db.accounts.add(account);
    if (input.openingBalanceMinor !== 0) {
      const { entry, postings } = buildOpeningEntry(account, input.openingBalanceMinor, { now, newId });
      await writeEntry(db, entry, postings);
    }
  });
  return id;
}

/** A new type or currency must still fit everything linked to the account, or those records stop making sense. */
async function linkedRecordErrors(db: PocketLedgerDB, current: Account, input: AccountInput, entries: JournalEntry[]): Promise<Record<string, string>> {
  const e: Record<string, string> = {};
  const currency = input.currencyCode !== current.currencyCode;
  if (!currency && input.accountType === current.accountType) return e;
  const id = current.id;
  const holdings = await db.holdings.where('accountId').equals(id).count();
  const statements = await db.statements.where('accountId').equals(id).count();
  const goals = await db.goals.filter((g) => g.accountId === id).toArray();
  const rules = await db.recurring.filter((r) => r.accountId === id || r.toAccountId === id).toArray();
  if (currency) {
    const linked = [holdings && 'holdings', statements && 'card statements', goals.length && 'savings goals', rules.length && 'recurring rules'].filter(Boolean);
    if (linked.length) e.currencyCode = `The currency can’t change while this account has ${linked.join(' and ')}. Remove or move them first.`;
    else if (entries.some((x) => x.deletedAt)) e.currencyCode = 'Entries in Recently deleted use this currency. Empty Recently deleted first.';
  }
  const next = ACCOUNT_TYPES[input.accountType];
  if (!next || input.accountType === current.accountType) return e;
  if (holdings && next.cls !== 'investment') e.accountType = 'This account has holdings, so it must stay an investment account. Delete the holdings first.';
  else if (statements && input.accountType !== 'credit_card') e.accountType = 'This card has statements, so it must stay a credit card. Delete the statements first.';
  else if (goals.length && next.liability) e.accountType = `The goal “${goals[0]!.name}” is kept here, so this can’t become a card or loan. Move the goal first.`;
  else if (next.liability && rules.some((r) => r.kind === 'income' && r.accountId === id)) e.accountType = 'Recurring income goes into this account, so it can’t become a card or loan. Change that rule first.';
  return e;
}

export async function updateAccount(db: PocketLedgerDB, id: string, input: AccountInput): Promise<void> {
  await db.transaction('rw', [db.accounts, db.entries, db.postings, db.statements, db.goals, db.holdings, db.recurring], async () => {
    const current = await db.accounts.get(id);
    if (!current) fail({ id: 'Account not found.' });
    const all = await entriesOnAccount(db, id);
    const live = all.filter((e) => !e.deletedAt && e.kind !== 'opening');
    const errors = validateAccountInput(input, { hasEntries: live.length > 0, current });
    const earliest = live.reduce<string | null>((m, e) => (!m || e.date < m ? e.date : m), null);
    Object.assign(errors, { ...(await linkedRecordErrors(db, current, input, all)), ...errors });
    if (earliest && input.openingDate > earliest) errors.openingDate = `There are entries from ${earliest}. Choose that date or earlier.`;
    if (Object.keys(errors).length) fail(errors);
    const now = nowISO();
    const next: Account = {
      ...current, name: input.name.trim(), accountType: input.accountType, currencyCode: input.currencyCode, openingDate: input.openingDate,
      savingsTier: input.savingsTier ?? null,
      institutionLabel: input.institutionLabel?.trim() || null, debt: input.debt ?? null, updatedAt: now,
    };
    await db.accounts.put(next);
    // The opening balance is a journal entry; keep it in step with the form.
    const opening = all.find((e) => e.kind === 'opening' && !e.deletedAt) ?? null;
    if (input.openingBalanceMinor === 0) {
      if (opening) {
        await db.postings.where('entryId').equals(opening.id).delete();
        await db.entries.delete(opening.id);
      }
    } else {
      const { entry, postings } = buildOpeningEntry(next, input.openingBalanceMinor, { now, newId, existing: opening });
      await writeEntry(db, entry, postings);
    }
  });
}

export async function setAccountArchived(db: PocketLedgerDB, id: string, isArchived: boolean): Promise<void> {
  await db.accounts.update(id, { isArchived, updatedAt: nowISO() });
}

/** Only accounts that were never used can be removed; others are archived. */
/**
 * Delete an account. Without `withEntries`, only an account with nothing but its opening balance can go.
 * With it, every entry that touches the account goes too, for good (not to Recently deleted), including
 * transfers to and from other accounts; the screen shows what that changes before asking.
 */
export async function deleteAccount(db: PocketLedgerDB, id: string, opts: { withEntries?: boolean } = {}): Promise<void> {
  await db.transaction('rw', [db.accounts, db.entries, db.postings, db.statements, db.goals, db.goalContributions, db.holdings, db.recurring], async () => {
    const all = await entriesOnAccount(db, id);
    if (!opts.withEntries && all.some((e) => e.kind !== 'opening')) fail({ id: 'This account has entries, so it can only be archived.' });
    // Recurring rules are never deleted behind your back: edit or remove them first.
    const rules = await db.recurring.filter((r) => r.accountId === id || r.toAccountId === id).toArray();
    if (rules.length) {
      const names = rules.slice(0, 3).map((r) => `“${r.name}”`).join(', ') + (rules.length > 3 ? ` and ${rules.length - 3} more` : '');
      fail({ id: `${rules.length === 1 ? 'A recurring rule uses' : `${rules.length} recurring rules use`} this account (${names}). Edit or delete ${rules.length === 1 ? 'it' : 'them'} under Bills & recurring first.` });
    }
    const gone = new Set(all.map((e) => e.id));
    const statements = new Set((await db.statements.where('accountId').equals(id).toArray()).map((s) => s.id));
    const now = nowISO();
    // Entries that stay lose links to what goes: a refund keeps its amount, a payment keeps its date.
    for (const e of await db.entries.filter((x) => !gone.has(x.id) && ((!!x.refundOfId && gone.has(x.refundOfId)) || (!!x.statementId && statements.has(x.statementId)))).toArray()) {
      await db.entries.update(e.id, { ...(e.refundOfId && gone.has(e.refundOfId) ? { refundOfId: null } : {}), ...(e.statementId && statements.has(e.statementId) ? { statementId: null } : {}), updatedAt: now });
    }
    for (const e of all) {
      await db.postings.where('entryId').equals(e.id).delete();
      await db.entries.delete(e.id);
    }
    // Goal contributions keep their amount; only the link to a removed transfer goes.
    for (const c of await db.goalContributions.filter((x) => !!x.entryId && gone.has(x.entryId)).toArray()) await db.goalContributions.update(c.id, { entryId: null });
    await db.statements.where('accountId').equals(id).delete();
    await db.holdings.where('accountId').equals(id).delete();
    // Goals kept in this account stay; they just no longer name an account.
    for (const g of await db.goals.filter((x) => x.accountId === id).toArray()) await db.goals.update(g.id, { accountId: null, updatedAt: now });
    await db.accounts.delete(id);
  });
}

/** Record the difference between the ledger and a real statement balance. */
export async function adjustBalance(db: PocketLedgerDB, accountId: string, actualBalanceMinor: number, date: ISODate, note?: string): Promise<string | null> {
  return db.transaction('rw', JOURNAL_TABLES(db), async () => {
    const acc = await db.accounts.get(accountId);
    if (!acc) fail({ accountId: 'Account not found.' });
    const state = await loadState(db);
    const current = accountBalance(acc, state, { asOf: date }) ?? 0;
    const diff = actualBalanceMinor - current;
    if (diff === 0) return null;
    return addEntryInTx(db, { type: 'adjustment', accountId, amountMinor: Math.abs(diff), direction: diff > 0 ? 'in' : 'out', date, description: 'Balance adjustment', notes: note ?? null });
  });
}

/**
 * Mark pending entries as cleared (your bank has posted them). Their lines don't change,
 * so the books stay balanced; they simply start counting in balances and reports.
 */
export async function markCleared(db: PocketLedgerDB, ids: string[]): Promise<number> {
  return db.transaction('rw', db.entries, async () => {
    let n = 0;
    const now = nowISO();
    for (const id of ids) {
      const e = await db.entries.get(id);
      if (!e || e.deletedAt || e.status !== 'pending') continue;
      await db.entries.update(id, { status: 'posted', postedAt: now, updatedAt: now });
      n += 1;
    }
    return n;
  });
}

/**
 * Reconcile in one step: mark the pending entries you say already cleared, then record
 * whatever difference remains as a balance adjustment. Both happen together or not at all.
 */
export async function reconcileAccount(db: PocketLedgerDB, accountId: string, bankBalanceMinor: number, date: ISODate, clearIds: string[], note?: string): Promise<{ adjustmentId: string | null; cleared: number }> {
  return db.transaction('rw', JOURNAL_TABLES(db), async () => {
    // Every selected entry must exist, be pending, not be deleted and touch this account; otherwise nothing changes.
    const wanted = [...new Set(clearIds)];
    for (const id of wanted) {
      const e = await db.entries.get(id);
      if (!e || e.deletedAt || e.status !== 'pending') fail({ clearIds: 'One of the entries you ticked is no longer pending. Close this screen and try again.' });
      const touches = await db.postings.where('entryId').equals(id).filter((p) => p.ledgerKind === 'account' && p.ledgerId === accountId).count();
      if (!touches) fail({ clearIds: 'One of the entries you ticked belongs to a different account, so nothing was changed.' });
    }
    const cleared = await markCleared(db, wanted);
    const adjustmentId = await adjustBalance(db, accountId, bankBalanceMinor, date, note);
    return { adjustmentId, cleared };
  });
}

/** Record the interest or fees a statement says were charged, as an expense on that card linked to the statement. */
export async function postStatementCharge(db: PocketLedgerDB, statementId: string, which: 'interest' | 'fees'): Promise<string> {
  return db.transaction('rw', JOURNAL_TABLES(db), async () => {
    const st = await db.statements.get(statementId);
    const acc = st ? await db.accounts.get(st.accountId) : undefined;
    if (!st || !acc) fail({ id: 'This statement no longer exists.' });
    const state = await loadState(db);
    const check = statementCheck(acc, st, state);
    const missing = which === 'interest' ? check.interest.missingMinor : check.fees.missingMinor;
    if (missing <= 0) fail({ id: `The ${which === 'interest' ? 'interest' : 'fees'} on this statement ${(which === 'interest' ? check.interest.chargedMinor : check.fees.chargedMinor) > 0 ? 'are already recorded' : 'weren’t entered'}.` });
    const cat = state.categories.find((c) => c.systemKey === which);
    if (!cat) fail({ id: 'The category for this charge is missing.' });
    return addEntryInTx(db, { type: 'expense', accountId: st.accountId, amountMinor: missing, date: st.statementDate, categoryId: cat.id, statementId: st.id, merchant: null, description: `${which === 'interest' ? 'Interest' : 'Fees'} on statement of ${st.statementDate}` });
  });
}

/* ---------------- entries ---------------- */

// Entry validation needs the edited lines and the purchase/refund family only.
// Keep the indexed reads inside the same write transaction as validation.
async function ctxFor(db: PocketLedgerDB, draft?: EntryDraft, existing?: JournalEntry) {
  const [accounts, categories, statements] = await Promise.all([
    db.accounts.toArray(), db.categories.toArray(), db.statements.toArray(),
  ]);
  const related = new Map<string, JournalEntry>();
  if (existing) related.set(existing.id, existing);
  const purchaseId = draft?.type === 'refund' ? draft.refundOfId
    : draft?.type === 'expense' && existing?.kind === 'expense' ? existing.id : null;
  if (purchaseId) {
    const purchase = related.get(purchaseId) ?? await db.entries.get(purchaseId);
    if (purchase) related.set(purchaseId, purchase);
    const refunds = await db.entries.where('refundOfId').equals(purchaseId).toArray();
    for (const refund of refunds) related.set(refund.id, refund);
  }
  const entries = [...related.values()];
  const postings = entries.length ? await db.postings.where('entryId').anyOf([...related.keys()]).toArray() : [];
  return makeCtx({ accounts, categories, statements, entries, postings });
}

async function addEntryInTx(db: PocketLedgerDB, draft: EntryDraft, creationId?: string): Promise<string> {
  const ctx = await ctxFor(db, draft);
  const errors = validateEntry(draft, ctx);
  if (Object.keys(errors).length) fail(errors);
  const { entry, postings } = buildEntry(draft, ctx, { now: nowISO(), newId, id: creationId });
  await db.entries.add(entry);
  await db.postings.bulkAdd(postings);
  return entry.id;
}

export async function addEntry(db: PocketLedgerDB, draft: EntryDraft, creationId?: string): Promise<string> {
  // The callback must itself be async so Dexie keeps every await inside the transaction.
  return db.transaction('rw', JOURNAL_TABLES(db), async () => await addEntryInTx(db, draft, creationId));
}

export async function updateEntry(db: PocketLedgerDB, id: string, draft: EntryDraft, expectedUpdatedAt?: string): Promise<void> {
  await db.transaction('rw', JOURNAL_TABLES(db), async () => {
    const existing = await db.entries.get(id);
    if (!existing || existing.deletedAt) fail({ id: 'This entry no longer exists.' });
    if (existing.kind === 'transfer') fail({ id: 'Edit transfers and payments as a whole.' });
    if (existing.kind === 'opening') fail({ id: 'Change an opening balance from the account’s settings.' });
    if (expectedUpdatedAt && existing.updatedAt !== expectedUpdatedAt) fail({ form: 'This transaction changed. Reopen it before editing.' });
    const ctx = await ctxFor(db, draft, existing);
    const errors = validateEntry(draft, ctx, { editingId: id });
    if (!draft.removeItems && ctx.lines.get(id)?.some(p => readItem(p.memo)) &&
        !draft.splits?.some(s => readItem(s.note))) {
      fail({ form: 'This draft is missing the saved items. Reopen the purchase before editing.' });
    }
    if (existing.kind === 'expense' && draft.type !== 'expense' && (await db.entries.where('refundOfId').equals(id).filter((e) => !e.deletedAt).count())) {
      errors.type = 'This purchase has refunds, so it must stay an expense.';
    }
    if (existing.kind === 'expense' && draft.type === 'expense') {
      const refunds = [...ctx.entries.values()].filter((r) => r.kind === 'refund' && r.refundOfId === id && !r.deletedAt && r.status !== 'void');
      const back = refunds.flatMap((r) => ctx.lines.get(r.id) ?? []).filter((l) => l.ledgerKind === 'account');
      const currency = ctx.accounts.get(draft.accountId)?.currencyCode;
      if (back.some((l) => l.currencyCode !== currency)) errors.accountId ??= 'This purchase has refunds in another currency, so it can’t move to this account.';
      else if (draft.amountMinor < back.reduce((sum, l) => sum + l.amountMinor, 0)) errors.amountMinor ??= 'The refunds for this purchase add up to more than that. Change the refunds first.';
      if (refunds.some((r) => r.date < draft.date)) errors.date ??= 'A refund for this purchase is dated earlier. Change the refund’s date first.';
    }
    if (Object.keys(errors).length) fail(errors);
    const { entry, postings } = buildEntry(draft, ctx, { now: nowISO(), newId, existing });
    await writeEntry(db, entry, postings);
  });
}

/* ---------------- transfers and payments ---------------- */

export async function addTransfer(db: PocketLedgerDB, draft: TransferDraft, creationId?: string): Promise<string> {
  return db.transaction('rw', JOURNAL_TABLES(db), async () => {
    const ctx = await ctxFor(db);
    const errors = validateTransfer(draft, ctx);
    if (Object.keys(errors).length) fail(errors);
    const { entry, postings } = buildTransfer(draft, ctx, { now: nowISO(), newId, id: creationId });
    await db.entries.add(entry);
    await db.postings.bulkAdd(postings);
    return entry.id;
  });
}

export async function updateTransfer(db: PocketLedgerDB, id: string, draft: TransferDraft, expectedUpdatedAt?: string): Promise<void> {
  await db.transaction('rw', JOURNAL_TABLES(db), async () => {
    const existing = await db.entries.get(id);
    if (!existing || existing.deletedAt || existing.kind !== 'transfer') fail({ id: 'This transfer no longer exists.' });
    if (expectedUpdatedAt && existing.updatedAt !== expectedUpdatedAt) fail({ form: 'This transaction changed. Reopen it before editing.' });
    const ctx = await ctxFor(db);
    const errors = validateTransfer(draft, ctx, { editingId: id });
    if (Object.keys(errors).length) fail(errors);
    const { entry, postings } = buildTransfer(draft, ctx, { now: nowISO(), newId, existing });
    await writeEntry(db, entry, postings);
  });
}

/* ---------------- delete / restore ---------------- */

/**
 * Soft delete. The entry and all of its lines leave every balance and report
 * at once (a transfer can never lose one side). Returns the ids for undo.
 */
export async function deleteEntry(db: PocketLedgerDB, id: string): Promise<string[]> {
  return db.transaction('rw', db.entries, async () => {
    const e = await db.entries.get(id);
    if (!e || e.deletedAt) return [];
    if (e.kind === 'opening') fail({ id: 'Change an opening balance from the account’s settings.' });
    if (e.kind === 'expense' && (await db.entries.where('refundOfId').equals(id).filter((r) => !r.deletedAt).count())) {
      fail({ id: 'Delete the refunds linked to this purchase first.' });
    }
    const now = nowISO();
    await db.entries.update(id, { deletedAt: now, updatedAt: now });
    return [id];
  });
}

export async function restoreEntries(db: PocketLedgerDB, ids: string[]): Promise<void> {
  await db.transaction('rw', [db.entries, db.postings, db.accounts, db.categories, db.statements, db.recurring], async () => {
    // Restoring goes through the same checks as adding: a refund can't return before its purchase, and so on.
    const state = await loadState(db);
    const problem = validateRestore(ids, state);
    if (problem) fail({ id: problem });
    const now = nowISO();
    // Serialize with confirm/link so restoring and replacing cannot both win.
    const restoring = new Set(ids);
    const entries = new Map(state.entries.map(e => [e.id, e]));
    for (const rule of await db.recurring.toArray()) {
      let changed = false;
      for (const h of rule.handled) {
        if (!h.entryId || !h.replacedEntryIds?.length) continue;
        const requested = h.replacedEntryIds.filter(id => restoring.has(id));
        if (!requested.length) continue;
        if (requested.length > 1 || restoring.has(h.entryId)) {
          fail({ id: 'Restore only one payment for the same recurring date.' });
        }
        const current = entries.get(h.entryId);
        if (current && !current.deletedAt && current.status !== 'void') {
          fail({ id: `${rule.name} already has a payment for ${h.date}. Delete that payment before restoring this one.` });
        }
        h.replacedEntryIds = [...h.replacedEntryIds.filter(id => !restoring.has(id)), h.entryId];
        h.entryId = requested[0]!;
        changed = true;
      }
      if (changed) await db.recurring.update(rule.id, { handled: rule.handled, updatedAt: now });
    }
    await Promise.all(ids.map((x) => db.entries.update(x, { deletedAt: null, updatedAt: now })));
  });
}

/** Permanently remove soft-deleted entries and their lines (explicit user action only). */
export async function purgeDeleted(db: PocketLedgerDB): Promise<number> {
  return db.transaction('rw', db.entries, db.postings, db.goalContributions, async () => {
    const all = await db.entries.toArray();
    const gone = new Set(all.filter((e) => !!e.deletedAt).map((e) => e.id));
    // Keep a purchase that a remaining refund still points to.
    for (const e of all) if (!gone.has(e.id) && e.refundOfId) gone.delete(e.refundOfId);
    const ids = [...gone];
    await db.postings.where('entryId').anyOf(ids).delete();
    await db.entries.bulkDelete(ids);
    // Goal contributions keep their amount; only the link to the removed transfer goes.
    for (const c of await db.goalContributions.filter((x) => !!x.entryId && gone.has(x.entryId)).toArray()) await db.goalContributions.update(c.id, { entryId: null });
    return ids.length;
  });
}

/* ---------------- categories ---------------- */

export async function addCategory(db: PocketLedgerDB, name: string, type: CategoryType, style?: CategoryStyle): Promise<string> {
  const n = name.trim();
  if (!n) fail({ name: 'Give the category a name.' });
  if (n.length > 40) fail({ name: 'Keep the name under 40 characters.' });
  return db.transaction('rw', db.categories, async () => {
    const all = await db.categories.toArray();
    if (all.some((c) => c.type === type && !c.isArchived && c.name.toLowerCase() === n.toLowerCase())) fail({ name: 'You already have that category.' });
    const now = nowISO();
    await checkParent(db,type,style?.parentCategoryId);
    const c: Category = { id: newId(), name: n, type, iconKey: style?.iconKey ?? 'tag', ...(style && { isEssential: type === 'expense' && style.isEssential }), colorToken: style?.colorToken ?? `c${(all.length % 8) + 1}`, parentCategoryId: style?.parentCategoryId ?? null, isSystem: false, systemKey: null, isArchived: false, sortOrder: all.length, createdAt: now, updatedAt: now };
    await db.categories.add(c);
    return c.id;
  });
}

export async function renameCategory(db: PocketLedgerDB, id: string, name: string): Promise<void> {
  const n = name.trim();
  if (!n) fail({ name: 'Give the category a name.' });
  await db.categories.update(id, { name: n.slice(0, 40), updatedAt: nowISO() });
}

export async function setCategoryArchived(db: PocketLedgerDB, id: string, isArchived: boolean): Promise<void> {
  await db.transaction('rw', db.categories, async () => {
    const source = await db.categories.get(id);
    if (!source) fail({ name: 'Category no longer exists.' });
    if (!isArchived && await db.categories.filter(c => c.id !== id && !c.isArchived && c.type === source.type && c.name.toLowerCase() === source.name.toLowerCase()).first())
      fail({ name: 'Rename this category before restoring it. A category with that name is already active.' });
    await db.categories.update(id, { isArchived, updatedAt: nowISO() });
  });
}

export async function setCategoryEssential(db: PocketLedgerDB, id: string, isEssential: boolean): Promise<void> {
  await db.categories.update(id, { isEssential, updatedAt: nowISO() });
}

/* ---------------- statements ---------------- */

export async function saveStatement(db: PocketLedgerDB, input: StatementInput, id?: string): Promise<string> {
  const today = todayIn((await getSettings(db)).timeZone);
  return db.transaction('rw', JOURNAL_TABLES(db), async () => {
    const ctx = await ctxFor(db);
    const errors = validateStatement(input, ctx, { id, today });
    if (Object.keys(errors).length) fail(errors);
    const now = nowISO();
    const existing = id ? await db.statements.get(id) : undefined;
    const st: CardStatement = {
      id: existing?.id ?? newId(), accountId: input.accountId, statementDate: input.statementDate,
      statementBalanceMinor: input.statementBalanceMinor, minimumPaymentMinor: input.minimumPaymentMinor, dueDate: input.dueDate,
      interestChargedMinor: input.interestChargedMinor ?? 0, feesChargedMinor: input.feesChargedMinor ?? 0, notes: input.notes?.trim() || null,
      createdAt: existing?.createdAt ?? now, updatedAt: now,
    };
    await db.statements.put(st);
    return st.id;
  });
}

/** Deleting a statement unlinks (never deletes) the payments recorded against it. */
export async function deleteStatement(db: PocketLedgerDB, id: string): Promise<void> {
  await db.transaction('rw', db.statements, db.entries, async () => {
    const now = nowISO();
    const linked = await db.entries.where('statementId').equals(id).toArray();
    await Promise.all(linked.map((e) => db.entries.update(e.id, { statementId: null, updatedAt: now })));
    await db.statements.delete(id);
  });
}

/* ---------------- settings & housekeeping ---------------- */

export async function getSettings(db: PocketLedgerDB): Promise<Settings> {
  return (await db.settings.get('app')) ?? defaultSettings();
}

export async function updateSettings(db: PocketLedgerDB, patch: Partial<Settings>): Promise<void> {
  if (patch.tracking !== undefined && !validTracking(patch.tracking)) fail({ tracking: 'Choose a mode and the required currencies.' });
  if (patch.baseCurrency && !isSupportedCurrency(patch.baseCurrency)) fail({ baseCurrency: 'Choose a supported currency.' });
  if (patch.monthStartDay != null && (patch.monthStartDay < 1 || patch.monthStartDay > 28)) fail({ monthStartDay: 'Choose a day from 1 to 28.' });
  if (patch.payday != null && !readPaySchedule(patch.payday)) fail({ payday: 'That payday schedule isn’t complete.' });
  if (patch.cushions != null && Object.keys(readCushions(patch.cushions)).length !== Object.keys(patch.cushions).length) fail({ cushions: 'Enter a cushion of 0 or more.' });
  for (const k of ['notBills', 'notDuplicates'] as const) {
    const list = patch[k];
    if (list != null && (!Array.isArray(list) || list.some((x) => typeof x !== 'string'))) fail({ [k]: 'That list isn’t valid.' });
  }
  await db.transaction('rw', db.settings, async () => {
    const cur = (await db.settings.get('app')) ?? defaultSettings();
    const next: SettingsRow = { ...cur, ...patch, key: 'app' };
    if (patch.payday !== undefined && validTracking(cur.tracking) && cur.tracking.active !== cur.baseCurrency) {
      next.otherPaydays = { ...cur.otherPaydays, [cur.tracking.active]: patch.payday };
      if (cur.payday === undefined) delete next.payday;
      else next.payday = cur.payday;
    }
    await db.settings.put(next);
  });
}

export async function getMeta<T>(db: PocketLedgerDB, key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined;
}

export async function setMeta(db: PocketLedgerDB, key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

/** Permanently erase every local record and start fresh (explicit, confirmed action). */
export async function clearAllData(db: PocketLedgerDB): Promise<void> {
  // Also forgets the Google connection and sync bookkeeping (kept in meta and the sync tables),
  // so erasing this device can never push deletions to your sheet.
  const tables = [db.accounts, db.entries, db.postings, db.categories, db.statements, db.budgets, db.goals, db.goalContributions, db.savedFilters, db.recurring, db.holdings, db.settings, db.meta, db.backupLog, db.syncRecords, db.syncConflicts, db.syncHistory];
  await db.transaction('rw', tables, async () => {
    await Promise.all(tables.map((t) => t.clear()));
    await db.categories.bulkAdd(defaultCategories(nowISO()));
    await db.settings.add(defaultSettings());
  });
}

/** Display only. Legacy notes cannot establish ownership. */
export const SAMPLE_NOTE = 'Sample: removed with the sample data';

/**
 * Remove only the clearly-labelled sample records: sample accounts, every
 * entry that touches one (whole entries, so nothing is left half-recorded),
 * their statements, and the sample budget and goal.
 */
export async function removeSampleData(db: PocketLedgerDB): Promise<void> {
  await db.transaction('rw', [db.accounts, db.entries, db.postings, db.statements, db.goals, db.goalContributions, db.recurring, db.holdings, db.budgets], async () => {
    await db.budgets.filter((b) => b.isSample === true).delete();
    const sampleGoals = (await db.goals.filter((g) => g.isSample === true).toArray()).map((g) => g.id);
    await db.goalContributions.where('goalId').anyOf(sampleGoals).delete();
    await db.goals.bulkDelete(sampleGoals);
    const ids = (await db.accounts.filter((a) => !!a.isSample).toArray()).map((a) => a.id);
    const now = nowISO();
    for (const g of await db.goals.filter((x) => !!x.accountId && ids.includes(x.accountId)).toArray()) await db.goals.update(g.id, { accountId: null, updatedAt: now });
    const entryIds = [...new Set((await db.postings.where('ledgerId').anyOf(ids).toArray()).filter((p) => p.ledgerKind === 'account').map((p) => p.entryId))];
    // A goal contribution keeps its amount and date; only the link to the removed transfer goes.
    const gone = new Set(entryIds);
    for (const c of await db.goalContributions.filter((x) => !!x.entryId && gone.has(x.entryId)).toArray()) await db.goalContributions.update(c.id, { entryId: null });
    // A real refund of a sample purchase keeps its amount too.
    for (const e of await db.entries.filter((x) => !!x.refundOfId && gone.has(x.refundOfId) && !gone.has(x.id)).toArray()) await db.entries.update(e.id, { refundOfId: null, updatedAt: now });
    await db.postings.where('entryId').anyOf(entryIds).delete();
    await db.entries.bulkDelete(entryIds);
    await db.statements.where('accountId').anyOf(ids).delete();
    await db.holdings.where('accountId').anyOf(ids).delete();
    await db.recurring.filter((x) => ids.includes(x.accountId) || (!!x.toAccountId && ids.includes(x.toAccountId))).delete();
    await db.accounts.bulkDelete(ids);
  });
}

async function checkParent(db: PocketLedgerDB, type: CategoryType, parent?: string | null, id?: string) {
  if (!parent) return;
  const c = await db.categories.get(parent);
  if (!c || c.type !== type || c.isArchived || c.parentCategoryId || parent === id ||
    (id && await db.categories.filter(x => x.parentCategoryId === id).first()))
    fail({name:'Choose an active main category of the same type. Only one level of subcategories is supported.'});
}
type CategoryStyle = Pick<Category, 'parentCategoryId' | 'iconKey' | 'colorToken' | 'isEssential'>;

export async function editCategory(db: PocketLedgerDB, id: string, name: string, style: CategoryStyle) {
  await db.transaction('rw', db.categories, async () => {
    const category = await db.categories.get(id);
    if (!category) fail({ name: 'Category no longer exists.' });
    const n = name.trim();
    if (!n || n.length > 40) fail({ name: 'Use a name of 1–40 characters.' });
    if (await db.categories.filter(c => c.id !== id && c.type === category.type && !c.isArchived && c.name.toLowerCase() === n.toLowerCase()).first())
      fail({ name: 'You already have that category.' });
    await checkParent(db,category.type,style.parentCategoryId,id);
    await db.categories.update(id, { ...(style.parentCategoryId !== undefined && {parentCategoryId:style.parentCategoryId}), name: n, iconKey: style.iconKey, colorToken: style.colorToken,
      isEssential: category.type === 'expense' && style.isEssential, updatedAt: nowISO() });
  });
}

// Inspect the full database, including hidden currencies, split lines and recoverable entries.
const categoryTables = (db: PocketLedgerDB) => [db.categories, db.entries, db.postings, db.budgets, db.recurring, db.savedFilters];
async function removalPlan(db: PocketLedgerDB, id: string) {
  const source = await db.categories.get(id);
  if (!source || source.isSystem || source.systemKey || id.startsWith('sys-'))
    fail({ category: 'Built-in categories can only be archived.' });
  const blockers: string[] = [];
  if (await db.budgets.filter(b => b.categoryId === id || !!b.rules?.categories.includes(id)).first()) blockers.push('budgets');
  if (await db.recurring.filter(r => r.categoryId === id).first()) blockers.push('recurring rules');
  if (await db.savedFilters.filter(f => f.spec.categoryId === id).first()) blockers.push('saved filters');
  if (await db.categories.filter(c => c.parentCategoryId === id).first()) blockers.push('subcategories');
  if (blockers.length) fail({ category: 'Change the linked ' + blockers.join(', ') + ' first, or archive this category.' });
  const lines = await db.postings.where('ledgerId').equals(id).filter(p => p.ledgerKind === 'category').toArray();
  const ids = [...new Set(lines.map(p => p.entryId))].sort();
  return { source, lines, count: ids.length, signature: JSON.stringify([source, ids]) };
}
export function previewCategoryRemoval(db: PocketLedgerDB, id: string) {
  return db.transaction('r', categoryTables(db), () => removalPlan(db, id));
}
export async function removeCategory(db: PocketLedgerDB, id: string, signature: string, destination?: string) {
  await db.transaction('rw', categoryTables(db), async () => {
    const plan = await removalPlan(db, id);
    if (signature !== plan.signature) fail({ category: 'Category usage changed. Review it again.' });
    if (plan.count) {
      const target = destination && await db.categories.get(destination);
      if (!target || target.id === id || target.type !== plan.source.type || target.isArchived || target.systemKey)
        fail({ category: 'Choose another active category of the same type.' });
      const ids = [...new Set(plan.lines.map(p => p.entryId))];
      // Preserve line IDs, amounts, dates, links and deleted status.
      await db.postings.bulkPut(plan.lines.map(p => ({ ...p, ledgerId: target.id })));
      await db.entries.where('id').anyOf(ids).modify({ updatedAt: nowISO() });
    }
    await db.categories.delete(id);
  });
}
