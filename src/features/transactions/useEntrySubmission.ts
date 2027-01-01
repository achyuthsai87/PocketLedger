import { useRef, useState } from 'react';
import { entryDate, type useEntryDraft } from '@/app/draft';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { todayIn } from '@/domain/dates';
import type { JournalEntry } from '@/domain/types';
import { ValidationError } from '@/domain/validation';
import { FIELD_MAP, rememberLastUsed, type EntryForm, type EntryMode } from './entryForm';
import { saveTransaction } from './saveTransaction';
import type { useEntryAttachments } from './useEntryAttachments';

export const TITLES: Record<EntryMode, string> = { expense: 'Expense', income: 'Income', transfer: 'Transfer', refund: 'Refund', adjustment: 'Balance adjustment' };

interface Options {
  form: EntryForm;
  currency: string;
  editId?: string;
  edited?: JournalEntry;
  baseUpdatedAt?: string;
  titleOf: string;
  statementId?: string;
  dateTouched: boolean;
  itemized: boolean;
  keypad: boolean;
  repeat: 'recurring' | 'subscription' | null;
  recovery: ReturnType<typeof useEntryDraft>;
  attachments: ReturnType<typeof useEntryAttachments>;
  showDetails: (target?: string) => void;
  setDetails: (open: boolean) => void;
  setMore: (open: boolean) => void;
  close: () => void;
}

export function useEntrySubmission(options: Options) {
  const { form: f, currency: cur, editId, edited, baseUpdatedAt, titleOf, statementId, dateTouched,
    itemized, keypad, repeat, recovery, attachments, showDetails, setDetails, setMore, close } = options;
  const { photos, storage, canUpload, unlink, checkingPhoto, setExportPages } = attachments;
  const { toast, openSheet } = useUI();
  const { accountsById, settings } = useLedger();
  const editing = !!editId;
  const iou = !editing && f.mode === 'transfer' ? f.iou : undefined;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  async function submit(another = false) {
    if (itemized && (!f.splits.length || f.splits.some(row => !row.amount))) {
      toast('Enter an amount for every item.'); return;
    }
    if (checkingPhoto || submitting.current) return; // no double submission from repeated taps
    submitting.current = true;
    recovery.submitting();
    setBusy(true);
    setErrors({});
    const pages: string[] = [];
    const errs: Record<string, string> = {};
    const db = getDb();
    try {
      // The ledger clock may still be between ticks just after local midnight.
      const date = entryDate(f, todayIn(settings.timeZone), editing || dateTouched);
      if (iou && !f.person?.trim() && keypad) showDetails('[aria-label="Person"]');
      const { id, queued, payment } = await saveTransaction(db, {
        form: f, creationId: recovery.creationId, date, currency: cur, settings, accountsById, statementId,
        editId, edited, baseUpdatedAt, titleOf, photos, storage, canUpload, unlink,
      }, pages);
      if (iou) {
        toast('Loan recorded in People & IOUs');
      } else {
        if (id) {
          const message = payment ? 'Payment recorded' : `${TITLES[f.mode]} saved`;
          toast(message, { action: { label: 'Undo', run: async () => { await repo.deleteEntry(db, id); } } });
        } else toast('Changes saved');
        if (f.mode === 'transfer') rememberLastUsed('transfer', { accountId: f.accountId, toAccountId: f.toAccountId });
        else rememberLastUsed(f.mode, { accountId: f.accountId, categoryId: f.categoryId || undefined });
      }
      if (queued) toast('Encrypted receipt saved here. Upload pending. Open the transaction to export compressed photos.');
      if (repeat && !editing && !another && !f.splitOn && !f.pending && (f.mode === 'expense' || f.mode === 'income')) {
        recovery.clear();
        openSheet({ kind: 'rule', subscription: repeat === 'subscription', seed: { mode: f.mode, amount: f.amount, accountId: f.accountId, merchant: f.merchant || undefined, payer: f.payer, categoryId: f.categoryId, date } });
      } else if (another) {
        recovery.clear();
        openSheet({ kind: 'entry', init: { mode: f.mode, accountId: f.accountId } });
      } else close();
    } catch (e) {
      recovery.failed();
      if (e instanceof Error && (e.name === 'QuotaExceededError' || /quota exceeded/i.test(e.message))) {
        setExportPages(pages);
        setErrors({ form: 'Device storage is full. Nothing was saved. Free space and retry without clearing PocketLedger data.' });
      } else if (e instanceof ValidationError) {
        for (const [k, v] of Object.entries(e.fields)) {
          const target = FIELD_MAP[k] ?? 'form';
          errs[target] = errs[target] ?? v;
        }
        if (errs.fee || errs.interest || errs.tags) setDetails(true);
        if (keypad && (errs.splits || errs.fee || errs.toAmount || errs.tags || errs.interest || errs.notes)) setMore(true);
        setErrors(errs);
      } else {
        setErrors({ form: e instanceof Error ? e.message : 'Something went wrong. Nothing was saved.' });
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return { errors, setErrors, busy, submit };
}
