import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { isClockTime, isISODate } from '@/domain/dates';
import type { LedgerState } from '@/domain/types';
import { emptyForm, type EntryForm } from '@/features/transactions/entryForm';

const KEY = 'pl-entry-draft';
const DAY = 86_400_000;

export interface EntryDraftSnapshot {
  form: EntryForm;
  // Reuse the journal primary key if a new entry is retried after a reload.
  creationId?: string;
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
      && (s.memo === undefined || typeof s.memo === 'string') && typeof s.amount === 'string' && typeof s.categoryId === 'string');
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
    if (d.creationId !== undefined) {
      if (d.editId || typeof d.creationId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(d.creationId)) return invalid;
      // The transaction committed before the previous page could clear its draft.
      if (state.entries.some(e => e.id === d.creationId)) {
        clearDraft();
        return null;
      }
    }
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
  const [creationId] = useState(() => editId ? undefined : restored?.creationId ?? crypto.randomUUID());
  const closed = useRef(false);
  const persist = useCallback((savedAt: number) => {
    if (closed.current) return;
    try { sessionStorage.setItem(KEY, JSON.stringify({ form, dateTouched, creationId, editId, baseUpdatedAt, savedAt })); }
    catch { /* The editor remains usable if session storage is blocked. */ }
  }, [form, dateTouched, creationId, editId, baseUpdatedAt]);
  useLayoutEffect(() => {
    if (closed.current) return;
    if (!dirty) { clearDraft(); return; }
    // Reopening alone must not extend a draft's lifetime.
    const savedAt = restored?.form === form && dateTouched === restored.dateTouched ? restored.savedAt : Date.now();
    const flush = () => persist(savedAt);
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    // Keep keystrokes recoverable even without pagehide. Coalesce large embedded photos.
    if (!form.receipt) { flush(); return; }
    const timer = window.setTimeout(flush, 300);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [form, dirty, dateTouched, editId, baseUpdatedAt, restored, persist]);

  return {
    creationId,
    submitting() { persist(Date.now()); },
    failed() {
      if (dirty) persist(Date.now());
      else clearDraft();
    },
    clear() { closed.current = true; clearDraft(); },
  };
}
