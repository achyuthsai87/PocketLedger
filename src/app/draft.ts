import { useLayoutEffect, useRef } from 'react';
import { isClockTime, isISODate } from '@/domain/dates';
import type { LedgerState } from '@/domain/types';
import { emptyForm, type EntryForm } from '@/features/transactions/entryForm';

const KEY = 'pl-entry-draft';
const DAY = 86_400_000;

export interface EntryDraftSnapshot {
  form: EntryForm;
  editId?: string;
  baseUpdatedAt?: string;
  dateTouched: boolean;
  savedAt: number;
}

export function clearDraft() {
  try { sessionStorage.removeItem(KEY); } catch { /* Session storage may be blocked. */ }
}

function validForm(input: unknown): input is EntryForm {
  if (!input || typeof input !== 'object') return false;
  const f = input as EntryForm;
  return Object.entries(emptyForm('')).every(([key, value]) => typeof f[key as keyof EntryForm] === typeof value)
    && ['expense', 'income', 'refund', 'transfer', 'adjustment'].includes(f.mode)
    && (f.direction === 'in' || f.direction === 'out') && (!f.date || isISODate(f.date))
    && (f.iou === undefined || (f.mode === 'transfer' && (f.iou === 'lent' || f.iou === 'borrowed')))
    && (f.person === undefined || typeof f.person === 'string')
    && (!f.due || isISODate(f.due))
    && (f.transactionTitle === undefined || (typeof f.transactionTitle === 'string' && f.transactionTitle.length <= 120))
    && (f.transactionTime === undefined || isClockTime(f.transactionTime))
    && Array.isArray(f.splits) && f.splits.every(s => s && Number.isSafeInteger(s.key)
      && typeof s.amount === 'string' && typeof s.categoryId === 'string');
}

type Recovery = { draft: EntryDraftSnapshot } | { notice: string } | null;

export function recoverDraft(state: Pick<LedgerState, 'entries' | 'accounts'>, now = Date.now()): Recovery {
  const invalid = { notice: 'The unfinished entry could not be restored. Check your transactions.' };
  let raw: string | null;
  try { raw = sessionStorage.getItem(KEY); } catch { return null; }
  if (!raw) return null;
  try {
    const d: EntryDraftSnapshot = JSON.parse(raw);
    if (!d || !validForm(d.form) || !Number.isSafeInteger(d.savedAt) || d.savedAt > now ||
      typeof d.dateTouched !== 'boolean' || (d.editId !== undefined && (typeof d.editId !== 'string' || !d.editId))) return invalid;
    if (now - d.savedAt > DAY) return { notice: 'The unfinished entry expired after 24 hours.' };
    if (d.editId) {
      const entry = state.entries.find(e => e.id === d.editId);
      if (!entry || entry.deletedAt || !d.baseUpdatedAt || entry.updatedAt !== d.baseUpdatedAt) {
        return { notice: 'The original transaction changed or was deleted. Unsaved edits were discarded.' };
      }
    }
    if ([d.form.accountId, d.form.toAccountId].some(id => id && !state.accounts.some(a => a.id === id))) return invalid;
    return { draft: d };
  } catch { return invalid; }
}

// An explicit date, including an explicitly chosen Today, stays fixed.
export function entryDate(form: EntryForm, today: string, fixed: boolean) {
  return fixed ? form.date : today;
}

export function useEntryDraft(form: EntryForm, dirty: boolean, dateTouched: boolean, editId?: string, baseUpdatedAt?: string, restored?: EntryDraftSnapshot) {
  const closed = useRef(false);
  const saving = useRef(false);
  useLayoutEffect(() => {
    if (closed.current) return;
    if (!dirty) { clearDraft(); return; }
    // Reopening alone must not extend a draft's lifetime.
    const savedAt = restored?.form === form && dateTouched === restored.dateTouched ? restored.savedAt : Date.now();
    const flush = () => {
      if (closed.current || saving.current) return;
      try { sessionStorage.setItem(KEY, JSON.stringify({ form, dateTouched, editId, baseUpdatedAt, savedAt })); }
      catch { /* The form remains usable without storage. */ }
    };
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    const timer = window.setTimeout(flush, 300);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [form, dirty, dateTouched, editId, baseUpdatedAt, restored]);

  return {
    // Eviction between a write and its acknowledgement must not offer a duplicate.
    submitting() {
      saving.current = true;
      try { sessionStorage.setItem(KEY, '{"pending":true}'); } catch { clearDraft(); }
    },
    failed() {
      saving.current = false;
      if (!dirty) { clearDraft(); return; }
      try { sessionStorage.setItem(KEY, JSON.stringify({ form, dateTouched, editId, baseUpdatedAt, savedAt: Date.now() })); }
      catch { clearDraft(); }
    },
    clear() { closed.current = true; clearDraft(); },
  };
}
