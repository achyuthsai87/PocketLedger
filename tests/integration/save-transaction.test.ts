import { renderHook } from '@testing-library/react';
import { clearDraft, recoverDraft, useEntryDraft } from '@/app/draft';
import { afterEach, expect, it, vi } from 'vitest';
import { PocketLedgerDB, defaultSettings } from '@/data/db';
import { createAccount, loadState } from '@/data/repo';
import { balancesByAccount } from '@/domain/ledger';
import { emptyForm, type EntryForm } from '@/features/transactions/entryForm';
import { saveTransaction } from '@/features/transactions/saveTransaction';

const date = '2026-12-01';
let db: PocketLedgerDB;

async function setup() {
  db = new PocketLedgerDB('save-transaction-test');
  await db.open();
  const accountId = await createAccount(db, {
    name: 'Cash', accountType: 'cash', currencyCode: 'USD', openingDate: date, openingBalanceMinor: 0,
  });
  const accountsById = new Map((await db.accounts.toArray()).map(a => [a.id, a]));
  return {
    accountId,
    save: (fields: Partial<EntryForm>) => saveTransaction(db, {
      form: { ...emptyForm(date), accountId, amount: '12.50', ...fields },
      accountsById, date, settings: defaultSettings(), currency: 'USD', titleOf: '',
      photos: [], storage: 'none', canUpload: false, unlink: false,
    }, []),
  };
}

afterEach(async () => {
  clearDraft();
  vi.restoreAllMocks();
  await db.delete();
});

it('records income and an itemized expense with the correct category amounts', async () => {
  const { save, accountId } = await setup();
  await save({ mode: 'income', categoryId: 'sys-salary', amount: '100' });
  const { id } = await save({ splitOn: true, splits: [
    { key: 1, categoryId: 'sys-groceries', amount: '10' },
    { key: 2, categoryId: 'sys-household', amount: '2.50' },
  ] });
  const state = await loadState(db);
  expect(state.entries).toHaveLength(2);
  expect(balancesByAccount(state).get(accountId)).toBe(8750);
  const parts = state.postings.filter(p => p.entryId === id && p.ledgerKind === 'category');
  expect(Object.fromEntries(parts.map(p => [p.ledgerId, p.amountMinor]))).toEqual({
    'sys-groceries': 1000, 'sys-household': 250,
  });
});

it.each(['expense', 'transfer'] as const)('rolls back an interrupted %s save and allows a clean retry', async mode => {
  const { save } = await setup();
  const fields = mode === 'expense' ? { mode, categoryId: 'sys-groceries' } : { mode, iou: 'lent' as const, person: 'Alex' };
  const before = await loadState(db);
  vi.spyOn(db.postings, 'bulkAdd').mockRejectedValueOnce(new Error('interrupted'));
  await expect(save(fields)).rejects.toThrow('interrupted');
  expect(await loadState(db)).toEqual(before);
  await save(fields);
  expect(await db.entries.count()).toBe(1);
  expect(await db.accounts.count()).toBe(mode === 'expense' ? 1 : 2);
});

it.each(['expense', 'transfer'] as const)('recovers a partial %s and prevents replay after the journal commits', async mode => {
  const { accountId } = await setup();
  const toAccountId = await createAccount(db, {
    name: 'Bank', accountType: 'checking', currencyCode: 'USD', openingDate: date, openingBalanceMinor: 0,
  });
  const form = { ...emptyForm(date), mode, accountId, amount: '12.', ...(mode === 'transfer' ? { toAccountId } : {
    splitOn: true, itemized: true, splits: [
      { key: 1, categoryId: 'sys-groceries', amount: '10', memo: 'Milk' },
      { key: 2, categoryId: 'sys-household', amount: '2.', memo: 'Soap' },
    ],
  }) };
  const first = renderHook(() => useEntryDraft(form, true, true));
  first.unmount();
  const result = recoverDraft(await loadState(db));
  if (!result || !('draft' in result)) throw Error('Missing partial draft');
  expect(result.draft.form).toEqual(form);
  const completed = { ...form, amount: '12.00', splits: form.splits.map(row => ({ ...row, amount: row.amount.replace('2.', '2.00') })) };
  const resumed = renderHook(() => useEntryDraft(completed, true, true, undefined, undefined, result.draft));
  resumed.result.current.submitting();
  resumed.unmount();
  const interrupted = recoverDraft(await loadState(db));
  if (!interrupted || !('draft' in interrupted)) throw Error('Lost the draft before commit');
  expect(interrupted.draft.creationId).toBe(result.draft.creationId);
  const input = {
    creationId: interrupted.draft.creationId, form: interrupted.draft.form, date, currency: 'USD',
    accountsById: new Map((await db.accounts.toArray()).map(a => [a.id, a])),
    settings: defaultSettings(), titleOf: '', photos: [], storage: 'none', canUpload: false, unlink: false,
  };
  const saved = await saveTransaction(db, input, []);
  expect(saved.id).toBe(result.draft.creationId);
  expect(recoverDraft(await loadState(db))).toBeNull();
  expect(sessionStorage.getItem('pl-entry-draft')).toBeNull();
  await expect(saveTransaction(db, input, [])).rejects.toThrow();
  expect(await db.entries.count()).toBe(1);
});
