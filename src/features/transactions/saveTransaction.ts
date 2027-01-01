import type { PocketLedgerDB } from '@/data/db';
import { prepareUpload, saveWithReceipt, type PendingReceipt } from '@/data/receiptDrive';
import * as repo from '@/data/repo';
import { ACCOUNT_TYPES, type Account, type JournalEntry, type Settings } from '@/domain/types';
import { ValidationError, type EntryDraft, type TransferDraft } from '@/domain/validation';
import { parseTags } from '@/domain/tags';
import { amountOf, type EntryForm } from './entryForm';
import { compressReceipt } from './Receipt';

interface Submission {
  form: EntryForm;
  date: string;
  currency: string;
  settings: Pick<Settings, 'locale' | 'baseCurrency' | 'tracking'>;
  accountsById: ReadonlyMap<string, Account>;
  statementId?: string;
  creationId?: string;
  editId?: string;
  edited?: JournalEntry;
  baseUpdatedAt?: string;
  titleOf: string;
  photos: readonly (File | string)[];
  storage: string;
  canUpload: boolean;
  unlink: boolean;
}

type Result = { id?: string; queued: boolean; payment?: boolean };

// Keep compressed pages available to the editor for export if storage fills up.
export async function saveTransaction(db: PocketLedgerDB, input: Submission, pages: string[]): Promise<Result> {
  const { form: f, date, currency: cur, settings, accountsById, statementId, editId, edited,
    baseUpdatedAt, titleOf, photos, storage, canUpload, unlink } = input;
  const tags = parseTags(f.tags);
  const errs: Record<string, string> = {};
  let queued: PendingReceipt | undefined;
  const withReceipt = <T>(write: () => Promise<T>) => saveWithReceipt(db, queued, write);
  const prepareReceipt = async () => {
    const original = photos[0];
    if (typeof original === 'string') return { receipt: original };
    if (!original || storage === 'none') return { receiptRef: unlink ? undefined : edited?.receiptRef };
    if (storage === 'local') {
      pages.push(await compressReceipt(original));
      return { receipt: pages[0] };
    }
    if (!canUpload) throw new Error('Reconnect Drive or choose another storage option.');
    if (photos.length > 100) throw new Error('Drive receipts support up to 100 photos.');
    for (const file of photos) pages.push(typeof file === 'string' ? file : await compressReceipt(file));
    queued = await prepareUpload(db, pages);
    return { receiptRef: 'drive1:' + queued.sha256 };
  };

  if (!editId && f.mode === 'transfer' && f.iou) {
    const acc = accountsById.get(f.accountId);
    const person = f.person?.trim();
    if (!person) throw Error('Enter a person’s name.');
    if (!acc || !['cash','savings','checking'].includes(acc.accountType)) throw Error('Choose a cash, checking or savings account.');
    if (f.due && f.due < date) throw Error('The due date must be on or after the loan date.');
    const amount = amountOf(f.amount, cur, settings.locale);
    if (amount.error || !amount.minor) throw Error(amount.error || 'Enter a positive amount.');
    const attachment = await prepareReceipt();
    const lent = f.iou === 'lent';
    // Create the IOU and its first posting together so a failed transfer leaves no account behind.
    await withReceipt(() => db.transaction('rw', [db.accounts, db.entries, db.postings, db.categories, db.statements], async () => {
      const id = await repo.createAccount(db, {
        name: person, accountType: lent ? 'other_asset' : 'other_debt',
        currencyCode: cur, openingBalanceMinor: 0, openingDate: date,
      }, { iou: f.due ? { due: f.due } : {} });
      await repo.addTransfer(db, {
        fromAccountId: lent ? acc.id : id, toAccountId: lent ? id : acc.id,
        amountMinor: amount.minor!, date, transactionTime: f.transactionTime, transactionTitle: f.transactionTitle,
        notes: f.notes || (lent ? 'Money lent' : 'Money borrowed'), ...attachment, tags,
      }, input.creationId);
    }));
    return { queued: !!queued };
  }

  if (f.mode === 'transfer') {
    const from = accountsById.get(f.accountId);
    const to = accountsById.get(f.toAccountId);
    if (!editId && settings.tracking && from && to && from.currencyCode !== to.currencyCode) {
      throw new Error('Choose two accounts in the same currency.');
    }
    const fc = from?.currencyCode ?? settings.baseCurrency;
    const a = amountOf(f.amount, fc, settings.locale);
    const ta = to && from && to.currencyCode !== from.currencyCode ? amountOf(f.toAmount, to.currencyCode, settings.locale) : { minor: null };
    const fee = amountOf(f.fee, fc, settings.locale, { optional: true });
    const interest = amountOf(f.interest, fc, settings.locale, { optional: true });
    if (a.error) errs.amountMinor = a.error;
    if ('error' in ta && ta.error) errs.toAmountMinor = ta.error;
    if (fee.error) errs.feeMinor = fee.error;
    if (interest.error) errs.interestMinor = interest.error;
    const loan = !!to && !!from && ACCOUNT_TYPES[to.accountType].liability && to.accountType !== 'credit_card' && to.currencyCode === from.currencyCode;
    const extraPrincipal = loan ? amountOf(f.extraPrincipal ?? '', fc, settings.locale, { optional: true }) : { minor: null };
    if ('error' in extraPrincipal && extraPrincipal.error) errs.extraPrincipalMinor = extraPrincipal.error;
    if (Object.keys(errs).length) throw new ValidationError(errs);
    const draft: TransferDraft = {
      fromAccountId: f.accountId, toAccountId: f.toAccountId, amountMinor: a.minor ?? 0, toAmountMinor: ta.minor,
      feeMinor: fee.minor, interestMinor: interest.minor, extraPrincipalMinor: extraPrincipal.minor, date, transactionTime: f.transactionTime, transactionTitle: f.transactionTitle, status: f.pending ? 'pending' : 'posted',
      description: edited?.description, ...await prepareReceipt(), excludeBudget: f.excludeBudget, assignedBudget: f.assignedBudget, tags, notes: f.notes, statementId: to?.accountType === 'credit_card' ? statementId ?? null : null,
    };
    if (editId) {
      await withReceipt(() => repo.updateTransfer(db, editId, draft, baseUpdatedAt));
      return { queued: !!queued };
    }
    const id = await withReceipt(() => repo.addTransfer(db, draft, input.creationId));
    return { id, queued: !!queued, payment: !!to && ACCOUNT_TYPES[to.accountType].liability };
  }

  const a = amountOf(f.amount, cur, settings.locale);
  if (a.error) errs.amountMinor = a.error;
  const splits = f.mode === 'expense' && f.splitOn
    ? f.splits.map((r) => {
      const s = amountOf(r.amount, cur, settings.locale);
      if (s.error) errs.splits = `Split parts: ${s.error}`;
      return { categoryId: r.categoryId, note:r.memo, amountMinor: s.minor ?? 0 };
    })
    : null;
  if (Object.keys(errs).length) throw new ValidationError(errs);
  const draft: EntryDraft = {
    removeItems: f.removeItems,
    type: f.mode as EntryDraft['type'], accountId: f.accountId, amountMinor: a.minor ?? 0, date, transactionTime: f.transactionTime, transactionTitle: f.transactionTitle,
    status: f.pending ? 'pending' : 'posted', categoryId: splits ? null : f.categoryId || null, splits,
    description: titleOf && ![f.merchant.trim(), f.payer.trim()].includes(titleOf) ? null : edited?.description, statementId: f.mode === 'expense' && f.statementId ? f.statementId : null,
    merchant: f.merchant, payer: f.payer, ...await prepareReceipt(), excludeBudget: f.excludeBudget, assignedBudget: f.assignedBudget, tags, notes: f.notes, refundOfId: f.mode === 'refund' ? f.refundOfId || null : null,
    direction: f.mode === 'adjustment' ? f.direction : null,
  };
  if (editId) {
    await withReceipt(() => repo.updateEntry(db, editId, draft, baseUpdatedAt));
    return { queued: !!queued };
  }
  const id = await withReceipt(() => repo.addEntry(db, draft, input.creationId));
  return { id, queued: !!queued };
}
