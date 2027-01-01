import { useState } from 'react';
import type { EntryDraftSnapshot } from '@/app/draft';
import { useLedger } from '@/app/ledger';
import { clockTimeIn } from '@/domain/dates';
import { entriesById } from '@/domain/journal';
import { shownName } from '@/domain/merchants';
import { emptyForm, formFromRecords, readLastUsed, type EntryForm, type EntryFormInit } from './entryForm';

export interface EntrySource {
  init?: EntryFormInit;
  editId?: string;
  restored?: EntryDraftSnapshot;
}

// Snapshot the edit revision once, even if sync refreshes the live entry.
export function useEntryForm({ init, editId, restored }: EntrySource, primary?: string) {
  const L = useLedger();
  const { state, settings, today, accountsById } = L;
  const editing = !!editId;
  // A reminder or refund may explicitly target a different tracked currency.
  const targetId = init?.toAccountId ?? init?.accountId;
  const scope = !editing && !restored && settings.tracking?.mode === 'separate'
    ? (targetId && accountsById.get(targetId)?.currencyCode) || L.base : null;
  const edited = editId ? entriesById(state.entries).get(editId) : undefined;
  // An imported title is shown as the merchant or payer. Changing it there replaces the title too.
  const titleOf = edited && !edited.merchant && !edited.payer ? shownName(edited).slice(0, 80) : '';

  const [baseUpdatedAt] = useState(() => restored?.baseUpdatedAt ?? edited?.updatedAt);
  const [dateTouched, setDateTouched] = useState(restored?.dateTouched ?? !!init?.date);
  const [f, setF] = useState<EntryForm>(() => {
    if (restored) return restored.form;
    if (editing) return formFromRecords(state, today, editId) ?? emptyForm(today);
    const mode = init?.mode ?? 'expense';
    const last = init?.manual ? {} : readLastUsed()[mode] ?? {};
    const active = state.accounts.filter(a => !a.isArchived && (!scope || a.currencyCode === scope));
    const okAcc = (id?: string) => (id && active.some((a) => a.id === id) ? id : '');
    const okCat = (id?: string) => (id && state.categories.some((c) => c.id === id && !c.isArchived) ? id : '');
    const only = active.length === 1 ? active[0]?.id : '';
    const source = okAcc(init?.accountId) || (mode === 'expense' && !init?.manual ? okAcc(primary) : '') || okAcc(last.accountId) || only || '';
    return {
      ...emptyForm(init?.date ?? today), mode, receipt: init?.receipt, transactionTime: init?.transactionTime ?? clockTimeIn(settings.timeZone),
      accountId: mode === 'transfer' && source === init?.toAccountId ? '' : source,
      toAccountId: okAcc(init?.toAccountId) || (mode === 'transfer' ? okAcc(last.toAccountId) : ''),
      categoryId: okCat(init?.categoryId) || (init?.receiptPhotos ? '' : okCat(last.categoryId)),
      refundOfId: init?.refundOfId ?? '',
      statementId: init?.statementId ?? '',
      amount: init?.amount ?? '',
      ...(init?.items ? { splitOn: true, itemized: true, splits: init.items } : {}),
      transactionTitle: init?.transactionTitle,
      merchant: init?.merchant ?? '',
      payer: init?.payer ?? '',
      tags: init?.tags?.join(', ') ?? '',
      notes: init?.notes ?? '',
    };
  });
  return { form: f, setForm: setF, edited, titleOf, baseUpdatedAt, scope, dateTouched, setDateTouched };
}
