import { readItem, itemOrder } from './itemMemo';
import { isReceiptPage, isReceiptRef } from './receiptRef';
import { validTags } from './tags';
import { isClockTime, isISODate, type ISODate } from './dates';
import { accountLine, assertBalanced, balanceProblem, categoryLines, linesByEntry, transferParts } from './journal';
import { sumMinor, currencyExponent, isMinor, isSupportedCurrency } from './money';
import {
  ACCOUNT_TYPES, EQUITY_ACCOUNTS,
  type Account, type AccountType, type CardStatement, type Category, type DebtProfile, type Direction,
  type JournalEntry, type LedgerKind, type LedgerState, type Posting, type PostingRole,
} from './types';

export type FieldErrors = Record<string, string>;

export class ValidationError extends Error {
  readonly fields: FieldErrors;
  constructor(fields: FieldErrors) {
    super(Object.values(fields)[0] ?? 'Invalid input');
    this.name = 'ValidationError';
    this.fields = fields;
  }
}

export interface Ctx {
  accounts: Map<string, Account>;
  categories: Map<string, Category>;
  entries: Map<string, JournalEntry>;
  /** Lines of each entry. */
  lines: ReadonlyMap<string, readonly Posting[]>;
  statements: Map<string, CardStatement>;
}

export function makeCtx(state: Pick<LedgerState, 'accounts' | 'categories' | 'entries' | 'postings' | 'statements'>): Ctx {
  return {
    accounts: new Map(state.accounts.map((a) => [a.id, a])),
    categories: new Map(state.categories.map((c) => [c.id, c])),
    entries: new Map(state.entries.map((e) => [e.id, e])),
    lines: linesByEntry(state.postings),
    statements: new Map(state.statements.map((s) => [s.id, s])),
  };
}

function systemCategory(ctx: Pick<Ctx, 'categories'>, key: string): Category | undefined {
  for (const c of ctx.categories.values()) if (c.systemKey === key) return c;
  return undefined;
}

const clean = (s: string | null | undefined, max: number): string | null => {
  const v = (s ?? '').trim();
  return v ? v.slice(0, max) : null;
};

function checkText(e: FieldErrors, field: string, value: string | null | undefined, max: number) {
  if (value && value.trim().length > max) e[field] = `Keep this under ${max} characters.`;
}

export interface BuildMeta {
  now: string;
  newId: () => string;
}

type LineSpec = { ledgerKind: LedgerKind; ledgerId: string; amountMinor: number; currencyCode: string; role?: PostingRole | null; memo?: string | null };

function toLines(entryId: string, specs: LineSpec[], newId: () => string): Posting[] {
  const lines = specs.map((s) => ({ id: newId(), entryId, ledgerKind: s.ledgerKind, ledgerId: s.ledgerId, amountMinor: s.amountMinor, currencyCode: s.currencyCode, role: s.role ?? null, memo: s.memo ?? null }));
  assertBalanced(lines);
  return lines;
}

function keepPostedAt(status: 'posted' | 'pending', now: string, existing?: JournalEntry | null): string | null {
  if (status !== 'posted') return null;
  return existing?.status === 'posted' ? existing.postedAt ?? now : now;
}

/* ------------------------------------------------------------------ */
/* Accounts                                                            */
/* ------------------------------------------------------------------ */

export interface AccountInput {
  name: string;
  accountType: AccountType;
  currencyCode: string;
  /**
   * Signed, asset perspective; for liabilities pass -owed. Stored as an
   * opening-balance journal entry against equity, never as a field.
   */
  openingBalanceMinor: number;
  openingDate: ISODate;
  institutionLabel?: string | null;
  savingsTier?: 'reserve' | null;
  debt?: DebtProfile | null;
}

function validateDebt(e: FieldErrors, d: DebtProfile | null | undefined) {
  if (!d) return;
  if (d.last4 != null && d.last4 !== '' && !/^\d{4}$/.test(d.last4)) e.last4 = 'Enter only the last 4 digits — never the full card number.';
  for (const l of d.creditLimits ?? []) {
    if (!isMinor(l.limitMinor) || l.limitMinor < 0) e.creditLimit = 'Enter a credit limit of zero or more.';
    if (!isISODate(l.effectiveDate)) e.creditLimit = 'The credit limit needs a valid date.';
  }
  if (d.aprBp != null && (!Number.isInteger(d.aprBp) || d.aprBp < 0 || d.aprBp > 99999)) e.apr = 'Enter an APR between 0% and 999.99%.';
  if (d.minimumPaymentMinor != null && (!isMinor(d.minimumPaymentMinor) || d.minimumPaymentMinor < 0)) e.minimumPayment = 'Enter a minimum payment of zero or more.';
  for (const p of d.paymentAmounts ?? []) {
    if (!isMinor(p.amountMinor) || p.amountMinor <= 0 || !isISODate(p.effectiveDate)) e.minimumPayment = 'Each past payment needs a date and an amount above zero.';
  }
  if (d.minimumRateBp != null && (!Number.isInteger(d.minimumRateBp) || d.minimumRateBp <= 0 || d.minimumRateBp > 10_000)) e.minimumRate = 'Enter a percentage above 0 and up to 100.';
  for (const [k, v] of [['paymentDueDay', d.paymentDueDay], ['statementCloseDay', d.statementCloseDay]] as const) {
    if (v != null && (!Number.isInteger(v) || v < 1 || v > 31)) e[k] = 'Choose a day from 1 to 31.';
  }
  if (d.originalAmountMinor != null && (!isMinor(d.originalAmountMinor) || d.originalAmountMinor < 0)) e.originalAmount = 'Enter the original amount.';
  for (const [k, v] of [['nextPaymentDate', d.nextPaymentDate], ['startDate', d.startDate], ['expectedEndDate', d.expectedEndDate]] as const) {
    if (v != null && v !== '' && !isISODate(v)) e[k] = 'Choose a valid date.';
  }
  checkText(e, 'notes', d.notes, 500);
}

function validateAccountFields(e: FieldErrors, a: Pick<Account, 'name' | 'accountType' | 'currencyCode' | 'openingDate' | 'institutionLabel' | 'savingsTier' | 'debt'>) {
  if (!a.name?.trim()) e.name = 'Give the account a name.';
  else checkText(e, 'name', a.name, 60);
  if (!ACCOUNT_TYPES[a.accountType]) e.accountType = 'Choose an account type.';
  if (!isSupportedCurrency(a.currencyCode)) e.currencyCode = 'Choose a supported currency.';
  if (!isISODate(a.openingDate)) e.openingDate = 'Choose the date of this balance.';
  if (a.savingsTier != null && (a.savingsTier !== 'reserve' || a.accountType !== 'savings')) {
    e.accountType = 'Reserve Tier applies only to savings accounts.';
  }
  checkText(e, 'institutionLabel', a.institutionLabel, 60);
  validateDebt(e, a.debt);
}

export function validateAccountInput(input: AccountInput, opts: { hasEntries?: boolean; current?: Account } = {}): FieldErrors {
  const e: FieldErrors = {};
  validateAccountFields(e, input);
  if (!e.currencyCode && opts.hasEntries && opts.current && opts.current.currencyCode !== input.currencyCode) e.currencyCode = 'The currency can’t change once an account has entries.';
  if (!isMinor(input.openingBalanceMinor)) e.openingBalanceMinor = 'Enter a valid opening balance.';
  // Only a card can start in credit (an overpayment the issuer owes back); a loan can't.
  else if (ACCOUNT_TYPES[input.accountType]?.liability && input.accountType !== 'credit_card' && input.openingBalanceMinor > 0) e.openingBalanceMinor = 'Enter what you owe as a positive amount.';
  return e;
}

/** Stored account record (used when checking a backup). */
function validateAccountRecord(a: Account): FieldErrors {
  const e: FieldErrors = {};
  validateAccountFields(e, a);
  return e;
}

/** The opening balance as a journal entry: the account against "Opening balances" (equity). */
export function buildOpeningEntry(account: Account, openingBalanceMinor: number, meta: BuildMeta & { existing?: JournalEntry | null }): { entry: JournalEntry; postings: Posting[] } {
  const id = meta.existing?.id ?? meta.newId();
  const cur = account.currencyCode;
  const postings = toLines(id, [
    { ledgerKind: 'account', ledgerId: account.id, amountMinor: openingBalanceMinor, currencyCode: cur },
    { ledgerKind: 'equity', ledgerId: 'eq-opening', amountMinor: -openingBalanceMinor, currencyCode: cur },
  ], meta.newId);
  const entry: JournalEntry = {
    id, kind: 'opening', status: 'posted', date: account.openingDate, postedAt: meta.existing?.postedAt ?? meta.now,
    description: 'Opening balance', merchant: null, payer: null, notes: null, refundOfId: null, statementId: null, recurringOccurrenceId: null,
    createdAt: meta.existing?.createdAt ?? meta.now, updatedAt: meta.now, deletedAt: null,
    ...(account.isSample || meta.existing?.isSample ? { isSample: true } : {}),
  };
  return { entry, postings };
}

/* ------------------------------------------------------------------ */
/* Single-account entries: income, expense, refund, adjustment         */
/* ------------------------------------------------------------------ */

type EntryType = 'income' | 'expense' | 'refund' | 'adjustment';

interface SplitDraft {
  categoryId: string;
  amountMinor: number;
  note?: string | null;
}

export interface EntryDraft {
  removeItems?: boolean;
  type: EntryType;
  accountId: string;
  amountMinor: number;
  date: ISODate;
  transactionTime?: string;
  transactionTitle?: string;
  status?: 'posted' | 'pending';
  categoryId?: string | null;
  splits?: SplitDraft[] | null;
  merchant?: string | null;
  payer?: string | null;
  description?: string | null;
  notes?: string | null;
  receipt?: string;
  receiptRef?: string;
  excludeBudget?: boolean;
  assignedBudget?: string;
  tags?: string[];
  refundOfId?: string | null;
  /** Adjustments only: which way the correction moves the balance. */
  direction?: Direction | null;
  /** Card interest or fee belonging to a statement. */
  statementId?: string | null;
}

/** Total of a purchase (its spending lines). */
function purchaseTotal(lines: readonly Posting[]): number {
  return categoryLines(lines).reduce((a, l) => a + l.amountMinor, 0);
}

function remainingIn(ctx: Pick<Ctx, 'entries' | 'lines'>, expense: JournalEntry, excludeId?: string): number {
  let refunded = 0;
  for (const e of ctx.entries.values()) {
    if (e.refundOfId !== expense.id || e.kind !== 'refund' || e.deletedAt || e.status === 'void' || e.id === excludeId) continue;
    refunded += accountLine(ctx.lines.get(e.id) ?? [])?.amountMinor ?? 0;
  }
  return purchaseTotal(ctx.lines.get(expense.id) ?? []) - refunded;
}

/** Refundable amount left on a purchase, excluding one refund being edited. */
export function refundableRemaining(expense: JournalEntry, state: Pick<LedgerState, 'entries' | 'postings'>, excludeId?: string): number {
  return remainingIn({ entries: new Map(state.entries.map((e) => [e.id, e])), lines: linesByEntry(state.postings) }, expense, excludeId);
}

function validateSplits(splits: SplitDraft[], totalMinor: number, ctx: Pick<Ctx, 'categories'>): string | null {
  if (splits.length < 2 && !readItem(splits[0]?.note)) return 'A split needs at least two parts.';
  let sum = 0;
  for (const s of splits) {
    const c = ctx.categories.get(s.categoryId);
    if (!c || c.type !== 'expense') return 'Choose a spending category for every part.';
    if (!isMinor(s.amountMinor) || s.amountMinor <= 0) return 'Every part needs an amount above zero.';
    sum += s.amountMinor;
  }
  if (sum !== totalMinor) return 'The parts must add up exactly to the total.';
  return null;
}

export function validateEntry(d: EntryDraft, ctx: Ctx, opts: { editingId?: string } = {}): FieldErrors {
  const e: FieldErrors = {};
  const isNew = !opts.editingId;
  if (!['income', 'expense', 'refund', 'adjustment'].includes(d.type)) e.type = 'Choose a type.';
  const acc = ctx.accounts.get(d.accountId);
  if (!acc) e.accountId = 'Choose an account.';
  else if (isNew && acc.isArchived) e.accountId = 'This account is archived. Unarchive it to add entries.';
  if (!isMinor(d.amountMinor) || d.amountMinor <= 0) e.amountMinor = 'Enter an amount above zero.';
  if (d.transactionTime !== undefined && !isClockTime(d.transactionTime)) e.transactionTime = 'Choose a valid time.';
  if (!isISODate(d.date)) e.date = 'Choose a valid date.';
  else if (acc && d.date < acc.openingDate) e.date = `${acc.name} starts on ${acc.openingDate}. Move its start date earlier to record older entries.`;
  if (d.status && d.status !== 'posted' && d.status !== 'pending') e.status = 'Choose posted or pending.';
  checkText(e, 'merchant', d.merchant, 80);
  checkText(e, 'payer', d.payer, 80);
  checkText(e, 'transactionTitle', d.transactionTitle, 120);
  checkText(e, 'description', d.description, 120);
  checkText(e, 'notes', d.notes, 500);
  if (!validReceipt(d.receipt, d.receiptRef)) e.form = 'Invalid receipt photo.';
  if (!validTags(d.tags)) e.tags = 'Use up to 12 tags, each at most 40 characters.';

  const category = d.categoryId ? ctx.categories.get(d.categoryId) : undefined;
  const needCategory = (type: 'income' | 'expense') => {
    if (!d.categoryId) e.categoryId = 'Choose a category.';
    else if (!category || category.type !== type) e.categoryId = type === 'income' ? 'Choose an income category.' : 'Choose a spending category.';
    else if (isNew && category.isArchived) e.categoryId = 'This category is archived.';
  };
  const hasSplits = !!d.splits && d.splits.length > 0;

  switch (d.type) {
    case 'income':
      needCategory('income');
      if (hasSplits) e.splits = 'Income can’t be split.';
      break;
    case 'expense':
      if (hasSplits) {
        if (d.categoryId) e.categoryId = 'A split entry takes its categories from its parts.';
        const err = isMinor(d.amountMinor) ? validateSplits(d.splits ?? [], d.amountMinor, ctx) : null;
        if (err) e.splits = err;
      } else needCategory('expense');
      if (d.statementId) {
        const st = ctx.statements.get(d.statementId);
        if (!st || st.accountId !== d.accountId) e.statementId = 'That statement belongs to a different card.';
      }
      break;
    case 'refund': {
      needCategory('expense');
      if (hasSplits) e.splits = 'Refunds can’t be split.';
      if (d.refundOfId) {
        const orig = ctx.entries.get(d.refundOfId);
        if (!orig || orig.kind !== 'expense' || orig.deletedAt) e.refundOfId = 'The original purchase wasn’t found.';
        else {
          const origCurrency = accountLine(ctx.lines.get(orig.id) ?? [])?.currencyCode;
          if (acc && origCurrency !== acc.currencyCode) e.accountId = 'Refund to an account in the same currency as the purchase.';
          if (isISODate(d.date) && d.date < orig.date) e.date = 'A refund can’t be dated before the purchase.';
          if (isMinor(d.amountMinor) && d.amountMinor > remainingIn(ctx, orig, opts.editingId)) e.amountMinor = 'Refunds can’t add up to more than the original purchase.';
        }
      }
      break;
    }
    case 'adjustment':
      if (d.direction !== 'in' && d.direction !== 'out') e.direction = 'Choose whether the balance goes up or down.';
      if (d.categoryId || hasSplits) e.categoryId = 'Adjustments don’t use categories.';
      break;
  }
  return e;
}

/**
 * Turn a validated draft into a balanced journal entry:
 *   income      debit the account, credit the income category
 *   expense     debit the spending category (or each split part), credit the account
 *   refund      debit the account, credit the spending category
 *   adjustment  the account against "Balance adjustments" (equity)
 * A card purchase credits the card, so what you owe grows; a refund to the
 * card debits it, so what you owe shrinks.
 */
export function buildEntry(d: EntryDraft, ctx: Ctx, meta: BuildMeta & { id?: string; existing?: JournalEntry | null }): { entry: JournalEntry; postings: Posting[] } {
  const acc = ctx.accounts.get(d.accountId);
  if (!acc) throw new ValidationError({ accountId: 'Choose an account.' });
  const id = meta.existing?.id ?? meta.id ?? meta.newId();
  const status = d.status ?? 'posted';
  const cur = acc.currencyCode;
  const amt = d.amountMinor;
  const account = (amountMinor: number): LineSpec => ({ ledgerKind: 'account', ledgerId: acc.id, amountMinor, currencyCode: cur });
  const category = (amountMinor: number): LineSpec => {
    if (!d.categoryId) throw new ValidationError({ categoryId: 'Choose a category.' });
    return { ledgerKind: 'category', ledgerId: d.categoryId, amountMinor, currencyCode: cur };
  };
  let specs: LineSpec[];
  switch (d.type) {
    case 'income':
      specs = [account(amt), category(-amt)];
      break;
    case 'expense':
      specs = [
        ...(d.splits?.length
          ? d.splits.map((s): LineSpec => ({ ledgerKind: 'category', ledgerId: s.categoryId, amountMinor: s.amountMinor, currencyCode: cur, memo: clean(s.note, 120) }))
          : [category(amt)]),
        account(-amt),
      ];
      break;
    case 'refund':
      specs = [account(amt), category(-amt)];
      break;
    case 'adjustment': {
      const signed = d.direction === 'in' ? amt : -amt;
      specs = [account(signed), { ledgerKind: 'equity', ledgerId: 'eq-adjustments', amountMinor: -signed, currencyCode: cur }];
      break;
    }
    default:
      throw new ValidationError({ type: 'Choose a type.' });
  }
  const postings = toLines(id, specs, meta.newId);
  const entry: JournalEntry = {
    id,
    kind: d.type,
    ...((d.removeItems || meta.existing?.itemsRemoved) && !d.splits?.some(s => readItem(s.note)) ? { itemsRemoved: true as const } : {}),
    status,
    date: d.date,
    transactionTime: d.transactionTime,
    ...(meta.existing?.reviewed ? { reviewed: true } : {}),
    transactionTitle: clean(d.transactionTitle, 120) ?? undefined,
    postedAt: keepPostedAt(status, meta.now, meta.existing),
    description: clean(d.description, 120),
    merchant: d.type === 'expense' || d.type === 'refund' ? clean(d.merchant, 80) : null,
    payer: d.type === 'income' ? clean(d.payer, 80) : null,
    notes: clean(d.notes, 500),
    ...(d.receipt ? { receipt: d.receipt } : {}),
    ...(d.receiptRef ? { receiptRef: d.receiptRef } : {}),
    ...(d.excludeBudget ? { excludeBudget: true } : d.assignedBudget ? { assignedBudget: d.assignedBudget } : {}),
    ...(d.tags?.length ? { tags: d.tags } : {}),
    refundOfId: d.type === 'refund' ? d.refundOfId ?? null : null,
    statementId: d.type === 'expense' ? d.statementId ?? null : null,
    recurringOccurrenceId: meta.existing?.recurringOccurrenceId ?? null,
    createdAt: meta.existing?.createdAt ?? meta.now,
    updatedAt: meta.now,
    deletedAt: null,
    ...(meta.existing?.isSample ? { isSample: true } : {}),
  };
  return { entry, postings };
}

/** Recreate the editable draft from a stored income/expense/refund/adjustment. */
export function entryDraftFromEntry(entry: JournalEntry, lines: readonly Posting[]): EntryDraft | null {
  if (entry.kind === 'transfer' || entry.kind === 'opening') return null;
  const acct = accountLine(lines);
  if (!acct) return null;
  const cats = categoryLines(lines);
  const split = entry.kind === 'expense' && (cats.length > 1 || !!readItem(cats[0]?.memo));
  return {
    type: entry.kind,
    accountId: acct.ledgerId,
    amountMinor: Math.abs(acct.amountMinor),
    date: entry.date,
    transactionTime: entry.transactionTime,
    transactionTitle: entry.transactionTitle,
    status: entry.status === 'pending' ? 'pending' : 'posted',
    categoryId: split ? null : cats[0]?.ledgerId ?? null,
    splits: split ? [...cats].sort((a,b)=>itemOrder(a.memo,b.memo)).map((c) => ({ categoryId: c.ledgerId, amountMinor: c.amountMinor, note: c.memo ?? null })) : null,
    merchant: entry.merchant ?? null,
    payer: entry.payer ?? null,
    description: entry.description ?? null,
    notes: entry.notes ?? null,
    receipt: entry.receipt, receiptRef: entry.receiptRef, excludeBudget: entry.excludeBudget, assignedBudget: entry.assignedBudget, tags: entry.tags,
    refundOfId: entry.refundOfId ?? null,
    direction: entry.kind === 'adjustment' ? (acct.amountMinor > 0 ? 'in' : 'out') : null,
    statementId: entry.statementId ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Transfers and debt payments                                         */
/* ------------------------------------------------------------------ */

export interface TransferDraft {
  fromAccountId: string;
  toAccountId: string;
  /** Leaves the source account (principal, for a debt payment). */
  amountMinor: number;
  /** Arrives at the destination; required only when currencies differ. */
  toAmountMinor?: number | null;
  /** Optional fee or interest paid from the source in the same operation. */
  feeMinor?: number | null;
  interestMinor?: number | null;
  /** The part of amountMinor paid to a loan on top of its regular payment. */
  extraPrincipalMinor?: number | null;
  date: ISODate;
  transactionTime?: string;
  transactionTitle?: string;
  status?: 'posted' | 'pending';
  description?: string | null;
  notes?: string | null;
  receipt?: string;
  receiptRef?: string;
  excludeBudget?: boolean;
  assignedBudget?: string;
  tags?: string[];
  /** Card payment applied to this billing statement. */
  statementId?: string | null;
}

export function validateTransfer(d: TransferDraft, ctx: Ctx, opts: { editingId?: string } = {}): FieldErrors {
  const e: FieldErrors = {};
  const isNew = !opts.editingId;
  const from = ctx.accounts.get(d.fromAccountId);
  const to = ctx.accounts.get(d.toAccountId);
  if (!from) e.fromAccountId = 'Choose the account the money leaves.';
  else if (isNew && from.isArchived) e.fromAccountId = 'This account is archived.';
  if (!to) e.toAccountId = 'Choose the account the money goes to.';
  else if (isNew && to.isArchived) e.toAccountId = 'This account is archived.';
  if (from && to && from.id === to.id) e.toAccountId = 'Choose two different accounts.';
  if (!isMinor(d.amountMinor) || d.amountMinor <= 0) e.amountMinor = 'Enter an amount above zero.';
  if (from && to && from.currencyCode !== to.currencyCode) {
    if (!isMinor(d.toAmountMinor) || (d.toAmountMinor ?? 0) <= 0) e.toAmountMinor = `Enter the amount that arrives in ${to.currencyCode}.`;
  } else if (d.toAmountMinor != null && d.toAmountMinor !== d.amountMinor) {
    e.toAmountMinor = 'Both sides of a same-currency transfer must match.';
  }
  for (const [k, v] of [['feeMinor', d.feeMinor], ['interestMinor', d.interestMinor]] as const) {
    if (v != null && (!isMinor(v) || v < 0)) e[k] = 'Enter zero or more.';
  }
  if (!e.amountMinor && !e.feeMinor && !e.interestMinor &&
      !isMinor(d.amountMinor + (d.feeMinor ?? 0) + (d.interestMinor ?? 0))) {
    e.amountMinor = 'The total including fees and interest is too large.';
  }
  if ((d.interestMinor ?? 0) > 0 && to && !ACCOUNT_TYPES[to.accountType].liability) e.interestMinor = 'Interest can only be part of a card or loan payment.';
  if (d.extraPrincipalMinor != null && d.extraPrincipalMinor !== 0) {
    if (!isMinor(d.extraPrincipalMinor) || d.extraPrincipalMinor < 0) e.extraPrincipalMinor = 'Enter zero or more.';
    else if (to && (!ACCOUNT_TYPES[to.accountType].liability || to.accountType === 'credit_card')) e.extraPrincipalMinor = 'Only a loan payment can include extra principal.';
    else if (from && to && from.currencyCode !== to.currencyCode) e.extraPrincipalMinor = 'Extra principal needs both accounts in the same currency.';
    else if (isMinor(d.amountMinor) && d.extraPrincipalMinor > d.amountMinor) e.extraPrincipalMinor = 'The extra part can’t be more than the amount.';
  }
  if ((d.feeMinor ?? 0) > 0 && !systemCategory(ctx, 'fees')) e.feeMinor = 'The Fees category is missing.';
  if ((d.interestMinor ?? 0) > 0 && !systemCategory(ctx, 'interest')) e.interestMinor = 'The Interest category is missing.';
  if (d.transactionTime !== undefined && !isClockTime(d.transactionTime)) e.transactionTime = 'Choose a valid time.';
  if (!isISODate(d.date)) e.date = 'Choose a valid date.';
  else {
    for (const a of [from, to]) if (a && d.date < a.openingDate) e.date = `${a.name} starts on ${a.openingDate}. Move its start date earlier to record older entries.`;
  }
  if (d.status && d.status !== 'posted' && d.status !== 'pending') e.status = 'Choose posted or pending.';
  if (d.statementId) {
    const st = ctx.statements.get(d.statementId);
    if (!st || !to || st.accountId !== to.id) e.statementId = 'That statement belongs to a different card.';
  }
  checkText(e, 'transactionTitle', d.transactionTitle, 120);
  checkText(e, 'description', d.description, 120);
  checkText(e, 'notes', d.notes, 500);
  if (!validReceipt(d.receipt, d.receiptRef)) e.form = 'Invalid receipt photo.';
  if (!validTags(d.tags)) e.tags = 'Use up to 12 tags, each at most 40 characters.';
  return e;
}

/** Implied exchange rate (destination units per source unit), for display only. */
export function impliedRate(amountMinor: number, fromCurrency: string, toAmountMinor: number, toCurrency: string): string {
  const rate = (toAmountMinor / 10 ** currencyExponent(toCurrency)) / (amountMinor / 10 ** currencyExponent(fromCurrency));
  return rate.toFixed(6);
}

/**
 * A transfer or debt payment as one balanced entry:
 *   credit the source by amount + fee + interest,
 *   debit the destination by the amount that arrives,
 *   debit "Fees & charges" / "Interest charges" by the fee and interest.
 * Across currencies, "Currency exchange" (equity) takes the amount in one
 * currency and gives the arriving amount in the other, so each currency
 * balances on its own and the two are never added together.
 */
export function buildTransfer(d: TransferDraft, ctx: Ctx, meta: BuildMeta & { id?: string; existing?: JournalEntry | null }): { entry: JournalEntry; postings: Posting[] } {
  const from = ctx.accounts.get(d.fromAccountId);
  const to = ctx.accounts.get(d.toAccountId);
  if (!from || !to) throw new ValidationError({ fromAccountId: 'Choose both accounts.' });
  const id = meta.existing?.id ?? meta.id ?? meta.newId();
  const status = d.status ?? 'posted';
  const sameCurrency = from.currencyCode === to.currencyCode;
  const toAmount = sameCurrency ? d.amountMinor : (d.toAmountMinor as number);
  const fee = d.feeMinor ?? 0;
  const interest = d.interestMinor ?? 0;
  const src = from.currencyCode;
  const specs: LineSpec[] = [{ ledgerKind: 'account', ledgerId: from.id, amountMinor: -sumMinor([d.amountMinor, fee, interest]), currencyCode: src }];
  if (fee > 0) {
    const c = systemCategory(ctx, 'fees');
    if (!c) throw new ValidationError({ feeMinor: 'The Fees category is missing.' });
    specs.push({ ledgerKind: 'category', ledgerId: c.id, amountMinor: fee, currencyCode: src, role: 'fee' });
  }
  if (interest > 0) {
    const c = systemCategory(ctx, 'interest');
    if (!c) throw new ValidationError({ interestMinor: 'The Interest category is missing.' });
    specs.push({ ledgerKind: 'category', ledgerId: c.id, amountMinor: interest, currencyCode: src, role: 'interest' });
  }
  if (!sameCurrency) {
    specs.push({ ledgerKind: 'equity', ledgerId: 'eq-fx', amountMinor: d.amountMinor, currencyCode: src, role: 'fx' });
    specs.push({ ledgerKind: 'equity', ledgerId: 'eq-fx', amountMinor: -toAmount, currencyCode: to.currencyCode, role: 'fx' });
  }
  specs.push({ ledgerKind: 'account', ledgerId: to.id, amountMinor: toAmount, currencyCode: to.currencyCode, role: 'principal' });
  const postings = toLines(id, specs, meta.newId);
  const entry: JournalEntry = {
    id,
    kind: 'transfer',
    status,
    date: d.date,
    transactionTime: d.transactionTime,
    ...(meta.existing?.reviewed ? { reviewed: true } : {}),
    transactionTitle: clean(d.transactionTitle, 120) ?? undefined,
    postedAt: keepPostedAt(status, meta.now, meta.existing),
    description: clean(d.description, 120),
    merchant: null,
    payer: null,
    notes: clean(d.notes, 500),
    ...(d.receipt ? { receipt: d.receipt } : {}),
    ...(d.receiptRef ? { receiptRef: d.receiptRef } : {}),
    ...(d.excludeBudget ? { excludeBudget: true } : d.assignedBudget ? { assignedBudget: d.assignedBudget } : {}),
    ...(d.tags?.length ? { tags: d.tags } : {}),
    refundOfId: null,
    statementId: d.statementId ?? null,
    ...(d.extraPrincipalMinor ? { extraPrincipalMinor: d.extraPrincipalMinor } : {}),
    recurringOccurrenceId: meta.existing?.recurringOccurrenceId ?? null,
    createdAt: meta.existing?.createdAt ?? meta.now,
    updatedAt: meta.now,
    deletedAt: null,
    ...(meta.existing?.isSample ? { isSample: true } : {}),
  };
  return { entry, postings };
}

/** Recreate the editable draft from a stored transfer. */
export function transferDraftFromEntry(entry: JournalEntry, lines: readonly Posting[]): TransferDraft | null {
  if (entry.kind !== 'transfer') return null;
  const t = transferParts(lines);
  if (!t) return null;
  const same = t.source.currencyCode === t.destination.currencyCode;
  return {
    fromAccountId: t.source.ledgerId,
    toAccountId: t.destination.ledgerId,
    amountMinor: t.principalMinor,
    toAmountMinor: same ? null : t.toAmountMinor,
    feeMinor: t.feeMinor || null,
    interestMinor: t.interestMinor || null,
    extraPrincipalMinor: entry.extraPrincipalMinor || null,
    date: entry.date,
    transactionTime: entry.transactionTime,
    transactionTitle: entry.transactionTitle,
    status: entry.status === 'pending' ? 'pending' : 'posted',
    description: entry.description ?? null,
    notes: entry.notes ?? null,
    receipt: entry.receipt, receiptRef: entry.receiptRef, excludeBudget: entry.excludeBudget, assignedBudget: entry.assignedBudget, tags: entry.tags,
    statementId: entry.statementId ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Card statements                                                     */
/* ------------------------------------------------------------------ */

export interface StatementInput {
  accountId: string;
  statementDate: ISODate;
  statementBalanceMinor: number;
  minimumPaymentMinor: number;
  dueDate: ISODate;
  interestChargedMinor?: number;
  feesChargedMinor?: number;
  notes?: string | null;
}

/**
 * With `opts` (saving from the app): the closing date can't be ahead of today, and a card can't have two
 * statements closing the same day, so one statement is never held back twice.
 */
export function validateStatement(s: StatementInput, ctx: Pick<Ctx, 'accounts'> & Partial<Pick<Ctx, 'statements'>>, opts?: { id?: string; today: ISODate }): FieldErrors {
  const e: FieldErrors = {};
  const acc = ctx.accounts.get(s.accountId);
  if (!acc || acc.accountType !== 'credit_card') e.accountId = 'Statements belong to a credit card.';
  if (!isISODate(s.statementDate)) e.statementDate = 'Choose the closing date.';
  else if (opts && s.statementDate > opts.today) e.statementDate = 'The closing date can’t be in the future. Add the statement once it closes.';
  else if (opts && [...(ctx.statements?.values() ?? [])].some((o) => o.id !== opts.id && o.accountId === s.accountId && o.statementDate === s.statementDate)) {
    e.statementDate = 'This card already has a statement closing on this date. Edit that one instead.';
  }
  if (!isISODate(s.dueDate)) e.dueDate = 'Choose the payment due date.';
  else if (isISODate(s.statementDate) && s.dueDate < s.statementDate) e.dueDate = 'The due date comes after the closing date.';
  if (!isMinor(s.statementBalanceMinor) || s.statementBalanceMinor < 0) e.statementBalanceMinor = 'Enter the statement balance (zero or more).';
  if (!isMinor(s.minimumPaymentMinor) || s.minimumPaymentMinor < 0) e.minimumPaymentMinor = 'Enter the minimum payment (zero or more).';
  else if (isMinor(s.statementBalanceMinor) && s.minimumPaymentMinor > s.statementBalanceMinor) e.minimumPaymentMinor = 'The minimum can’t be more than the statement balance.';
  for (const k of ['interestChargedMinor', 'feesChargedMinor'] as const) {
    const v = s[k];
    if (v != null && (!isMinor(v) || v < 0)) e[k] = 'Enter zero or more.';
  }
  checkText(e, 'notes', s.notes, 500);
  return e;
}

/* ------------------------------------------------------------------ */
/* Whole-ledger integrity (used before importing a backup)             */
/* ------------------------------------------------------------------ */

const KINDS = ['income', 'expense', 'transfer', 'refund', 'adjustment', 'opening'];
const STATUSES = ['posted', 'pending', 'void'];

/** Why an entry's lines don't have the shape its kind requires, or null. */
function shapeProblem(e: JournalEntry, lines: readonly Posting[], ctx: Ctx): string | null {
  const acct = lines.filter((l) => l.ledgerKind === 'account');
  const cats = lines.filter((l) => l.ledgerKind === 'category');
  const eq = lines.filter((l) => l.ledgerKind === 'equity');
  const catType = (l: Posting) => ctx.categories.get(l.ledgerId)?.type;
  const one = acct.length === 1 ? (acct[0] as Posting) : null;
  switch (e.kind) {
    case 'income':
      return one && one.amountMinor > 0 && !eq.length && cats.length > 0 && cats.every((c) => catType(c) === 'income' && c.amountMinor < 0) ? null : 'income must move money from an income category into one account';
    case 'expense':
      return one && one.amountMinor < 0 && !eq.length && cats.length > 0 && cats.every((c) => catType(c) === 'expense' && c.amountMinor > 0) ? null : 'a purchase must move money from one account into spending categories';
    case 'refund':
      return one && one.amountMinor > 0 && !eq.length && cats.length === 1 && cats.every((c) => catType(c) === 'expense' && c.amountMinor < 0) ? null : 'a refund must move money from a spending category back into one account';
    case 'adjustment':
      return one && !cats.length && eq.length === 1 && eq[0]?.ledgerId === 'eq-adjustments' ? null : 'an adjustment must be between one account and Balance adjustments';
    case 'opening':
      return one && !cats.length && eq.length === 1 && eq[0]?.ledgerId === 'eq-opening' ? null : 'an opening balance must be between one account and Opening balances';
    case 'transfer': {
      const t = transferParts(lines);
      if (!t) return 'a transfer needs exactly one account the money leaves and one it reaches';
      if (t.source.ledgerId === t.destination.ledgerId) return 'a transfer needs two different accounts';
      if (t.principalMinor <= 0) return 'a transfer must move an amount above zero';
      if (!cats.every((c) => (c.role === 'fee' || c.role === 'interest') && catType(c) === 'expense' && c.amountMinor > 0 && c.currencyCode === t.source.currencyCode)) return 'only a fee or interest can be charged with a transfer';
      const same = t.source.currencyCode === t.destination.currencyCode;
      if (same && eq.length) return 'a same-currency transfer has no exchange lines';
      if (!same && !(eq.length === 2 && eq.every((l) => l.ledgerId === 'eq-fx') && new Set(eq.map((l) => l.currencyCode)).size === 2)) return 'a currency exchange needs one exchange line per currency';
      return null;
    }
    default:
      return 'unknown kind';
  }
}

export function checkLedgerIntegrity(state: LedgerState): string[] {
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
  uniq('accounts', state.accounts);
  uniq('entries', state.entries);
  uniq('lines', state.postings);
  uniq('categories', state.categories);
  uniq('statements', state.statements);
  const ctx = makeCtx(state);

  for (const a of state.accounts) for (const m of Object.values(validateAccountRecord(a))) say(`account ${a.id}: ${m}`);
  for (const c of state.categories) if (c.type !== 'income' && c.type !== 'expense') say(`category ${c.id}: unknown type`);

  for (const p of state.postings) {
    if (!ctx.entries.has(p.entryId)) say(`line ${p.id}: its entry is missing`);
    if (p.ledgerKind === 'account') {
      const a = ctx.accounts.get(p.ledgerId);
      if (!a) say(`line ${p.id}: account not found`);
      // An entry in the trash may predate a currency change. It counts nowhere, and validateRestore checks it before it can return.
      else if (a.currencyCode !== p.currencyCode && !ctx.entries.get(p.entryId)?.deletedAt) say(`line ${p.id}: currency differs from its account`);
    } else if (p.ledgerKind === 'category') {
      if (!ctx.categories.has(p.ledgerId)) say(`line ${p.id}: category not found`);
    } else if (p.ledgerKind === 'equity') {
      if (!(p.ledgerId in EQUITY_ACCOUNTS)) say(`line ${p.id}: unknown equity account`);
    } else say(`line ${p.id}: unknown ledger kind`);
  }

  const openings = new Map<string, number>();
  for (const e of state.entries) {
    if (!validReceipt(e.receipt, e.receiptRef)) say(`entry ${e.id}: invalid receipt`);
    if (!validTags(e.tags)) say(`entry ${e.id}: invalid tags`);
    if (!KINDS.includes(e.kind)) { say(`entry ${e.id}: unknown kind`); continue; }
    if (!STATUSES.includes(e.status)) say(`entry ${e.id}: unknown status`);
    if (e.reviewed !== undefined && typeof e.reviewed !== 'boolean') say('Invalid review status');
    if (e.transactionTitle !== undefined && (typeof e.transactionTitle !== 'string' || e.transactionTitle.length > 120)) say('Invalid transaction title');
    if (e.transactionTime !== undefined && !isClockTime(e.transactionTime)) say('Invalid transaction time');
    if (!isISODate(e.date)) say(`entry ${e.id}: invalid date`);
    if (e.extraPrincipalMinor != null && (!isMinor(e.extraPrincipalMinor) || e.extraPrincipalMinor < 0)) say(`entry ${e.id}: invalid extra principal`);
    const lines = ctx.lines.get(e.id) ?? [];
    const unbalanced = balanceProblem(lines);
    if (unbalanced) { say(`entry ${e.id}: ${unbalanced}`); continue; }
    const shape = shapeProblem(e, lines, ctx);
    if (shape) say(`entry ${e.id}: ${shape}`);
    if (e.refundOfId) {
      const o = ctx.entries.get(e.refundOfId);
      if (e.kind !== 'refund' || !o || o.kind !== 'expense') say(`entry ${e.id}: refunded purchase not found`);
    }
    if (e.statementId) {
      const st = ctx.statements.get(e.statementId);
      if (!st || !lines.some((l) => l.ledgerKind === 'account' && l.ledgerId === st.accountId)) say(`entry ${e.id}: statement belongs to another card`);
    }
    if (e.kind === 'opening' && !e.deletedAt) {
      const acct = accountLine(lines);
      const a = acct && ctx.accounts.get(acct.ledgerId);
      if (a) {
        openings.set(a.id, (openings.get(a.id) ?? 0) + 1);
        if (e.date !== a.openingDate) say(`entry ${e.id}: opening balance dated differently from its account`);
      }
    }
  }
  for (const [accountId, n] of openings) if (n > 1) say(`account ${accountId}: more than one opening balance`);

  for (const st of state.statements) {
    // Older versions let a card with statements change type. The statement is intact, so it is no reason to refuse a backup.
    for (const [k, m] of Object.entries(validateStatement(st, ctx))) if (k !== 'accountId' || !ctx.accounts.has(st.accountId)) say(`statement ${st.id}: ${m}`);
  }
  return problems;
}

/**
 * Whether soft-deleted entries can safely come back. A deleted entry may have
 * been valid when it was removed but not any more (its account was deleted, or
 * the purchase a refund points to is still in the trash). Returns a plain
 * sentence for the first problem, or null when every entry can return.
 */
export function validateRestore(ids: readonly string[], state: LedgerState): string | null {
  const ctx = makeCtx(state);
  const back = new Set(ids);
  for (const id of ids) {
    const e = ctx.entries.get(id);
    if (!e) return 'That entry no longer exists.';
    if (!e.deletedAt) continue;
    if (e.kind === 'opening') return 'Opening balances can’t be restored this way.';
    const lines = ctx.lines.get(e.id) ?? [];
    for (const l of lines) {
      if (l.ledgerKind !== 'account') continue;
      const a = ctx.accounts.get(l.ledgerId);
      if (!a) return 'Its account no longer exists, so it can’t be restored.';
      if (l.currencyCode !== a.currencyCode) return `${a.name} now uses a different currency, so it can’t be restored.`;
      if (e.date < a.openingDate) return `It is dated before ${a.name} existed, so it can’t be restored.`;
    }
    if (e.kind === 'refund' && e.refundOfId) {
      const o = ctx.entries.get(e.refundOfId);
      if (!o) return 'The purchase it refunds no longer exists.';
      if (o.deletedAt && !back.has(o.id)) return 'Restore the purchase this refund belongs to first.';
    }
    if (e.statementId && !ctx.statements.has(e.statementId)) return 'The card statement it was linked to no longer exists.';
  }
  // Everything together must still add up: no refund beyond its purchase, no broken shapes.
  const after: LedgerState = { ...state, entries: state.entries.map((e) => (back.has(e.id) ? { ...e, deletedAt: null } : e)) };
  const afterCtx = makeCtx(after);
  for (const id of ids) {
    const e = afterCtx.entries.get(id);
    if (e?.kind === 'refund' && e.refundOfId) {
      const o = afterCtx.entries.get(e.refundOfId);
      if (o && remainingIn(afterCtx, o) < 0) return 'Together with the other refunds, it would refund more than the purchase.';
    }
  }
  const mine = checkLedgerIntegrity(after).filter((m) => ids.some((id) => m.includes(id)));
  return mine[0] ?? null;
}

function validReceipt(photo: unknown, ref: unknown) {
  if (ref !== undefined) return photo === undefined && isReceiptRef(ref);
  return photo === undefined || isReceiptPage(photo);
}
