import { changeTags } from '@/data/manageTags';
import { tagUsage } from '@/domain/tags';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import { PocketLedgerDB, SCHEMA_V1 } from '@/data/db';
import * as repo from '@/data/repo';
import { canonicalJSON, createBackup, encryptBackup, readBackup, restoreBackup, type BackupFile } from '@/data/backup';
import { JOURNAL_CSV_HEADER, transactionsToCsv } from '@/data/csv';
import { checkBooks, openingBalanceOf } from '@/domain/journal';
import { accountBalance, balancesByAccount, totalsByCurrency } from '@/domain/ledger';
import { periodContaining } from '@/domain/dates';
import { periodSummary } from '@/domain/reports';
import { checkLedgerIntegrity, ValidationError } from '@/domain/validation';
import { readable } from '../helpers';
import { v1Balances, v1Fixture } from '../fixtures/v1';

let n = 0;
const dbs: PocketLedgerDB[] = [];
async function freshDb(name = `test-${Date.now()}-${++n}`) {
  const db = new PocketLedgerDB(name);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
});

async function seeded() {
  const db = await freshDb();
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
  const sav = await repo.createAccount(db, { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 50_000, openingDate: '2026-01-01' });
  const card = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -20_000, openingDate: '2026-01-01', debt: { last4: '4242', creditLimits: [{ effectiveDate: '2026-01-01', limitMinor: 500_000 }], aprBp: 2499 } });
  return { db, chk, sav, card };
}
const balance = async (db: PocketLedgerDB, id: string) => accountBalance((await db.accounts.get(id))!, await repo.loadState(db));
const linesOf = async (db: PocketLedgerDB, entryId: string) => readable(await db.postings.where('entryId').equals(entryId).toArray());
const counts = async (db: PocketLedgerDB) => ({ entries: await db.entries.count(), postings: await db.postings.count() });

describe('repositories', () => {
  it('seeds categories and settings on first open', async () => {
    const db = await freshDb();
    expect(await db.categories.where('systemKey').equals('interest').count()).toBe(1);
    expect((await repo.getSettings(db)).baseCurrency).toBe('USD');
  });

  it('stores an opening balance as an entry against equity and keeps it in step with the account', async () => {
    const { db, chk } = await seeded();
    const state = await repo.loadState(db);
    expect(openingBalanceOf(chk, state)).toBe(100_000);
    const opening = state.entries.find((e) => e.kind === 'opening' && state.postings.some((p) => p.entryId === e.id && p.ledgerId === chk))!;
    expect(await linesOf(db, opening.id)).toEqual([[chk, 100_000], ['eq-opening', -100_000]]);
    const input = { name: 'Checking', accountType: 'checking' as const, currencyCode: 'USD', openingDate: '2025-12-01' };
    await repo.updateAccount(db, chk, { ...input, openingBalanceMinor: 120_000 });
    expect(await balance(db, chk)).toBe(120_000);
    expect((await db.entries.get(opening.id))!.date).toBe('2025-12-01');
    await repo.updateAccount(db, chk, { ...input, openingBalanceMinor: 0 });
    expect(await db.entries.get(opening.id)).toBeUndefined();
    expect(await balance(db, chk)).toBe(0);
    expect(checkBooks(await repo.loadState(db)).ok).toBe(true);
  });

  it('writes a transfer as one balanced entry and edits it as a whole', async () => {
    const { db, chk, sav } = await seeded();
    const id = await repo.addTransfer(db, { fromAccountId: chk, toAccountId: sav, amountMinor: 30_000, feeMinor: 200, date: '2026-12-03' });
    expect(await linesOf(db, id)).toEqual([[sav, 30_000], ['sys-fees', 200], [chk, -30_200]]);
    await repo.updateTransfer(db, id, { fromAccountId: chk, toAccountId: sav, amountMinor: 45_000, date: '2026-12-04' });
    expect(await linesOf(db, id)).toEqual([[sav, 45_000], [chk, -45_000]]);
    expect((await db.entries.get(id))!.date).toBe('2026-12-04');
    expect(await balance(db, chk)).toBe(55_000);
    expect(await balance(db, sav)).toBe(95_000);
  });

  it('deleting a transfer removes both sides at once, and undo restores it', async () => {
    const { db, chk, card } = await seeded();
    const id = await repo.addTransfer(db, { fromAccountId: chk, toAccountId: card, amountMinor: 20_000, date: '2026-12-20' });
    const ids = await repo.deleteEntry(db, id);
    expect(ids).toEqual([id]);
    expect(await balance(db, chk)).toBe(100_000);
    expect(await balance(db, card)).toBe(-20_000);
    await repo.restoreEntries(db, ids);
    expect(await balance(db, chk)).toBe(80_000);
    expect(await balance(db, card)).toBe(0);
  });

  it('rolls back completely when writing the lines fails part-way', async () => {
    const { db, chk, sav } = await seeded();
    const before = await counts(db);
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000000');
    await expect(repo.addTransfer(db, { fromAccountId: chk, toAccountId: sav, amountMinor: 1_000, date: '2026-12-03' })).rejects.toThrow();
    await expect(repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 6_000, date: '2026-12-02', splits: [{ categoryId: 'sys-groceries', amountMinor: 4_000 }, { categoryId: 'sys-household', amountMinor: 2_000 }] })).rejects.toThrow();
    vi.restoreAllMocks();
    expect(await counts(db)).toEqual(before);
  });

  it('refuses invalid entries without writing anything', async () => {
    const { db, chk } = await seeded();
    const before = await counts(db);
    await expect(repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 0, date: '2026-12-02', categoryId: 'sys-dining' })).rejects.toBeInstanceOf(ValidationError);
    await expect(repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 6_000, date: '2026-12-02', splits: [{ categoryId: 'sys-groceries', amountMinor: 4_000 }, { categoryId: 'sys-household', amountMinor: 1_000 }] })).rejects.toThrow(/add up exactly/);
    expect(await counts(db)).toEqual(before);
  });

  it('replaces an entry’s lines atomically on edit', async () => {
    const { db, chk } = await seeded();
    const id = await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 6_000, date: '2026-12-02', splits: [{ categoryId: 'sys-groceries', amountMinor: 4_000 }, { categoryId: 'sys-household', amountMinor: 2_000 }] });
    await repo.updateEntry(db, id, { type: 'expense', accountId: chk, amountMinor: 7_000, date: '2026-12-02', splits: [{ categoryId: 'sys-groceries', amountMinor: 5_000 }, { categoryId: 'sys-household', amountMinor: 2_000 }] });
    expect(await linesOf(db, id)).toEqual([['sys-groceries', 5_000], ['sys-household', 2_000], [chk, -7_000]]);
  });

  it('protects a purchase that has refunds from being deleted first', async () => {
    const { db, card } = await seeded();
    const buy = await repo.addEntry(db, { type: 'expense', accountId: card, amountMinor: 5_000, date: '2026-12-02', categoryId: 'sys-shopping' });
    await repo.addEntry(db, { type: 'refund', accountId: card, amountMinor: 1_000, date: '2026-12-03', categoryId: 'sys-shopping', refundOfId: buy });
    await expect(repo.deleteEntry(db, buy)).rejects.toThrow(/refunds/);
  });

  it('opening balances can’t be deleted or edited as transactions', async () => {
    const { db } = await seeded();
    const opening = (await db.entries.toArray()).find((e) => e.kind === 'opening')!;
    await expect(repo.deleteEntry(db, opening.id)).rejects.toThrow(/account’s settings/);
  });

  it('records a reconciliation adjustment for the exact difference', async () => {
    const { db, chk } = await seeded();
    const id = await repo.adjustBalance(db, chk, 98_765, '2026-12-10');
    expect(await balance(db, chk)).toBe(98_765);
    expect(await linesOf(db, id!)).toEqual([['eq-adjustments', 1_235], [chk, -1_235]]);
    expect(await repo.adjustBalance(db, chk, 98_765, '2026-12-10')).toBeNull();
  });

  it('deleting a statement unlinks its payments but keeps them', async () => {
    const { db, chk, card } = await seeded();
    const st = await repo.saveStatement(db, { accountId: card, statementDate: '2026-12-01', statementBalanceMinor: 20_000, minimumPaymentMinor: 2_500, dueDate: '2026-12-26' });
    const id = await repo.addTransfer(db, { fromAccountId: chk, toAccountId: card, amountMinor: 5_000, date: '2026-12-10', statementId: st });
    await repo.deleteStatement(db, st);
    expect((await db.entries.get(id))!.statementId).toBeNull();
    expect(await linesOf(db, id)).toEqual([[card, 5_000], [chk, -5_000]]);
  });

  it('only unused accounts can be deleted (with their opening balance)', async () => {
    const { db, chk, sav } = await seeded();
    await repo.addEntry(db, { type: 'income', accountId: chk, amountMinor: 100, date: '2026-12-01', categoryId: 'sys-tips' });
    await expect(repo.deleteAccount(db, chk)).rejects.toThrow(/archived/);
    await repo.deleteAccount(db, sav);
    expect(await db.accounts.get(sav)).toBeUndefined();
    expect(await db.postings.where('ledgerId').equals(sav).count()).toBe(0);
    expect(checkBooks(await repo.loadState(db)).ok).toBe(true);
  });

  it('purging keeps a purchase that a remaining refund points to', async () => {
    const { db, card } = await seeded();
    const buy = await repo.addEntry(db, { type: 'expense', accountId: card, amountMinor: 5_000, date: '2026-12-02', categoryId: 'sys-shopping' });
    const refund = await repo.addEntry(db, { type: 'refund', accountId: card, amountMinor: 1_000, date: '2026-12-03', categoryId: 'sys-shopping', refundOfId: buy });
    await repo.deleteEntry(db, refund);
    await repo.deleteEntry(db, buy);
    // A refund can't come back before its purchase through the app; this simulates older data where it did.
    await db.entries.update(refund, { deletedAt: null });
    expect(await repo.purgeDeleted(db)).toBe(0);
    expect(checkLedgerIntegrity(await repo.loadState(db))).toEqual([]);
  });
});

describe('upgrading an existing v1 database', () => {
  it('converts single-entry records to the journal on first open without changing a number', async () => {
    const name = `upgrade-${Date.now()}-${++n}`;
    const v1 = v1Fixture();
    const old = new Dexie(name);
    old.version(1).stores(SCHEMA_V1);
    await old.open();
    await old.table('accounts').bulkAdd(v1.accounts);
    await old.table('transactions').bulkAdd(v1.transactions);
    await old.table('splits').bulkAdd(v1.splits);
    await old.table('categories').bulkAdd(v1.categories);
    await old.table('statements').bulkAdd(v1.statements);
    await old.table('settings').add({ key: 'app', baseCurrency: 'USD', onboarded: true });
    old.close();

    const db = await freshDb(name);
    expect(db.verno).toBe(7);
    expect(db.tables.map((t) => t.name).sort()).toEqual(['accounts', 'backupLog', 'budgets', 'categories', 'entries', 'goalContributions', 'goals', 'holdings', 'meta', 'postings', 'recurring', 'savedFilters', 'settings', 'statements', 'syncConflicts', 'syncHistory', 'syncRecords']);
    const state = await repo.loadState(db);
    expect(checkLedgerIntegrity(state)).toEqual([]);
    expect(checkBooks(state).ok).toBe(true);
    const before = v1Balances(v1);
    const after = balancesByAccount(state);
    for (const a of v1.accounts) expect(after.get(a.id), a.id).toBe(before.get(a.id));
    expect(periodSummary(state, periodContaining('month', '2026-12-15'), 'USD')).toMatchObject({ income: 200_000, spending: 17_300, debtRepayments: 32_000 });
    expect((await repo.getSettings(db)).onboarded).toBe(true);
    // And the upgraded database keeps working normally.
    await repo.addEntry(db, { type: 'expense', accountId: 'chk', amountMinor: 1_000, date: '2026-12-21', categoryId: 'sys-dining' });
    expect(await balance(db, 'chk')).toBe((before.get('chk') ?? 0) - 1_000);
  });
});

describe('backup and restore', () => {
  async function populated() {
    const s = await seeded();
    await repo.addEntry(s.db, { type: 'income', accountId: s.chk, amountMinor: 200_000, date: '2026-12-01', categoryId: 'sys-salary' });
    await repo.addEntry(s.db, { type: 'expense', accountId: s.card, amountMinor: 6_000, date: '2026-12-02', splits: [{ categoryId: 'sys-groceries', amountMinor: 4_000 }, { categoryId: 'sys-household', amountMinor: 2_000 }] });
    await repo.addTransfer(s.db, { fromAccountId: s.chk, toAccountId: s.card, amountMinor: 26_000, date: '2026-12-20' });
    await repo.saveStatement(s.db, { accountId: s.card, statementDate: '2026-12-01', statementBalanceMinor: 20_000, minimumPaymentMinor: 2_500, dueDate: '2026-12-26' });
    await repo.updateSettings(s.db, { baseCurrency: 'USD', monthStartDay: 15 });
    return s;
  }
  const resign = async (file: BackupFile) => {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJSON(file.data)));
    file.integrity.sha256 = [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
  };

  it('keeps the original undo copy when a subsequent restore fails', async () => {
    const { restoreWithSafetyCopy, getSafetySnapshot, undoFromSafetySnapshot } = await import('@/data/safety');
    const { db } = await populated();
    const file = await createBackup(db, 'test');
    await restoreWithSafetyCopy(db, await createBackup(await freshDb(), 'test'), 'first');
    const write = vi.spyOn(db.entries, 'bulkAdd').mockRejectedValueOnce(Error('write failed'));
    await expect(restoreWithSafetyCopy(db, file, 'second')).rejects.toThrow();
    write.mockRestore();
    expect((await getSafetySnapshot(db))?.counts.transactions).toBe(3);
    await undoFromSafetySnapshot(db);
    expect(await db.entries.toArray()).toEqual(file.data.entries);
  });

  it('rolls back the replacement if pausing sync fails', async () => {
    const { restoreWithSafetyCopy } = await import('@/data/safety');
    const { db } = await populated();
    const before = await db.entries.toArray();
    const file = await createBackup(await freshDb(), 'test');
    await db.meta.put({ key: 'google:connection', value: {} });
    const put = db.meta.put.bind(db.meta);
    const spy = vi.spyOn(db.meta, 'put').mockImplementation((row) => {
      if (row.key === 'sync:state') throw Error('cannot pause');
      return put(row);
    });
    await expect(restoreWithSafetyCopy(db, file, 'test')).rejects.toThrow('cannot pause');
    spy.mockRestore();
    expect(await db.entries.toArray()).toEqual(before);
    expect(await db.meta.get('safety:snapshot')).toBeUndefined();
  });

  it('round-trips everything into a clean installation with identical balances', async () => {
    const { db } = await populated();
    const file = await createBackup(db, '0.2.0');
    expect(file.schemaVersion).toBe(5);
    expect(file.integrity.counts).toMatchObject({ accounts: 3, transactions: 3, entries: 6, statements: 1, budgets: 0, goals: 0 });
    const fresh = await freshDb();
    const check = await readBackup(JSON.stringify(file));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    await restoreBackup(fresh, check.backup);
    for (const t of ['accounts', 'entries', 'postings', 'categories', 'statements'] as const) expect(await fresh[t].count()).toBe(await db[t].count());
    expect(totalsByCurrency(await repo.loadState(fresh)).get('USD')).toEqual(totalsByCurrency(await repo.loadState(db)).get('USD'));
    expect((await repo.getSettings(fresh)).monthStartDay).toBe(15);
  });

  it('round-trips an encrypted backup and rejects a wrong password', async () => {
    const { db } = await populated();
    const enc = await encryptBackup(await createBackup(db, '0.2.0'), 'correct horse', 100_000);
    const text = JSON.stringify(enc);
    expect(text).not.toContain('Checking');
    expect((await readBackup(text)).ok).toBe(false);
    expect(await readBackup(text, 'wrong password')).toMatchObject({ ok: false, reason: 'wrong_password' });
    const ok = await readBackup(text, 'correct horse');
    expect(ok.ok && ok.encrypted).toBe(true);
  });

  it('rejects malformed, tampered, newer and unbalanced files without changing existing data', async () => {
    const { db } = await populated();
    const before = await counts(db);
    const file = await createBackup(db, '0.2.0');
    const tampered = JSON.parse(JSON.stringify(file)) as BackupFile;
    tampered.data.postings[0]!.amountMinor += 1;
    const newer = { ...file, schemaVersion: 99 };
    const unbalanced = JSON.parse(JSON.stringify(file)) as BackupFile;
    const transfer = unbalanced.data.entries.find((e) => e.kind === 'transfer')!;
    unbalanced.data.postings.find((p) => p.entryId === transfer.id && p.amountMinor > 0)!.amountMinor = 1;
    await resign(unbalanced); // only the double-entry check can catch it now

    for (const text of ['not json', '{"format":"something-else"}', JSON.stringify(tampered), JSON.stringify(newer), JSON.stringify(unbalanced)]) {
      expect((await readBackup(text)).ok).toBe(false);
    }
    expect(await readBackup(JSON.stringify(tampered))).toMatchObject({ errors: [expect.stringMatching(/checksum/)] });
    expect(await readBackup(JSON.stringify(newer))).toMatchObject({ errors: [expect.stringMatching(/newer version/)] });
    expect(await readBackup(JSON.stringify(unbalanced))).toMatchObject({ errors: [expect.stringMatching(/don’t balance/)] });
    expect(await counts(db)).toEqual(before);
  });

  it('restores a backup made before double-entry (schema v1), converting it on import', async () => {
    const v1 = v1Fixture();
    const data = { ...v1, settings: null };
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJSON(data)));
    const sha256 = [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
    const text = JSON.stringify({ format: 'pocketledger-backup', formatVersion: 1, schemaVersion: 1, appVersion: '0.1.0', exportedAt: '2026-12-12T00:00:00.000Z', data, integrity: { counts: {}, sha256 } });
    const check = await readBackup(text);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.backup.schemaVersion).toBe(5);
    const fresh = await freshDb();
    await restoreBackup(fresh, check.backup);
    const after = balancesByAccount(await repo.loadState(fresh));
    for (const [id, v] of v1Balances(v1)) expect(after.get(id), id).toBe(v);
  });

  it('a restore that fails part-way leaves the existing data intact', async () => {
    const { db } = await populated();
    const before = await db.entries.toArray();
    const file = await createBackup(db, '0.2.0');
    file.data.entries.push({ ...file.data.entries[0]! }); // duplicate primary key
    await expect(restoreBackup(db, file)).rejects.toThrow();
    expect(await db.entries.toArray()).toEqual(before);
  });

  it('exports the journal as CSV: one row per line, debits equal credits, formulas guarded', async () => {
    const { db, chk } = await populated();
    await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 100, date: '2026-12-21', categoryId: 'sys-dining', merchant: '=HYPERLINK("x")' });
    const csv = transactionsToCsv(await repo.loadState(db));
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(JOURNAL_CSV_HEADER.join(','));
    expect(lines).toHaveLength(1 + (await db.postings.count()));
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    const debitIdx = JOURNAL_CSV_HEADER.indexOf('Debit');
    let debits = 0;
    let credits = 0;
    for (const l of lines.slice(1)) {
      const cells = l.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, ''));
      debits += Math.round(Number(cells[debitIdx] || 0) * 100);
      credits += Math.round(Number(cells[debitIdx + 1] || 0) * 100);
    }
    expect(debits).toBe(credits);
    expect(csv).toMatch(/Groceries,Expense,40\.00,,USD/);
  });
});

describe('currency tracking', () => {
  it('rejects incomplete or duplicate selections without overwriting the current view', async () => {
    const db = await freshDb();
    for (const mode of ['single', 'together', 'separate'] as const) {
      for (const currencies of [[], ['USD', 'USD'], ['INR'], ['USD', 'XYZ']]) {
        await expect(repo.updateSettings(db, { tracking: { mode, active: 'USD', currencies } })).rejects.toThrow();
      }
    }
    expect((await repo.getSettings(db)).tracking).toBeUndefined();
  });

  it('preserves hidden accounts, independently scheduled paydays and cash across backup restore', async () => {
    const { viewSettings, trackedState } = await import('@/domain/tracking');
    const { safeToSpend } = await import('@/domain/safeToSpend');
    const db = await freshDb();
    const today = '2026-06-10';
    for (const currencyCode of ['USD', 'INR']) {
      await repo.createAccount(db, { name: currencyCode, currencyCode, accountType: 'cash',
        openingBalanceMinor: currencyCode === 'USD' ? 20000 : 500000, openingDate: today });
    }
    const currencies = ['USD', 'INR'];
    await repo.updateSettings(db, { tracking: { mode: 'separate', currencies, active: 'USD' }, payday: { frequency: 'monthly', days: [20] } });
    await repo.updateSettings(db, { tracking: { mode: 'separate', currencies, active: 'INR' } });
    expect(viewSettings(await repo.getSettings(db)).payday).toBeUndefined();
    await repo.updateSettings(db, { payday: { frequency: 'monthly', days: [25] } });
    await repo.updateSettings(db, { tracking: { mode: 'single', currencies: ['INR'], active: 'INR' } });
    const copy = await freshDb();
    const check = await readBackup(JSON.stringify(await createBackup(db, '0.30.0')));
    if (!check.ok) throw new Error('Restore failed');
    await restoreBackup(copy, check.backup);
    const state = await repo.loadState(copy);
    expect(state.accounts).toHaveLength(2);
    expect(trackedState(state, (await repo.getSettings(copy)).tracking!).accounts.map(a => a.currencyCode)).toEqual(['INR']);
    for (const mode of ['together', 'separate'] as const) {
      for (const active of currencies) {
        await repo.updateSettings(copy, { tracking: { mode, currencies, active } });
        const s = viewSettings(await repo.getSettings(copy));
        expect(s.payday?.days).toEqual([active === 'USD' ? 20 : 25]);
        const result = safeToSpend({ state, currency: s.baseCurrency, today, prefs: s, payday: s.payday ?? null,
          recurring: [], budgets: [], goals: [], contributions: [], leadDays: 5, cushionMinor: 0 });
        expect(result.restOfMonthMinor).toBe(active === 'USD' ? 20000 : 500000);
      }
    }
  });
});

it('round trips transfer tags through backup and removes them without changing balances', async () => {
  const { db, chk, sav } = await seeded();
  const transfer = { fromAccountId: chk, toAccountId: sav, amountMinor: 1200, date: '2026-02-01' };
  const tags = ['Work', 'Summer trip'];
  const id = await repo.addTransfer(db, { ...transfer, tags });
  const copy = await freshDb();
  await restoreBackup(copy, await createBackup(db, 'test'));
  expect((await copy.entries.get(id))?.tags).toEqual(tags);
  expect(transactionsToCsv(await repo.loadState(copy))).toContain('"Work, Summer trip"');
  await repo.updateTransfer(copy, id, { ...transfer, tags: [] });
  expect((await copy.entries.get(id))?.tags).toBeUndefined();
  expect(await balance(copy, chk)).toBe(98800);
  await expect(repo.updateTransfer(copy, id, { ...transfer, tags: ['x'.repeat(41)] })).rejects.toThrow(ValidationError);
});

describe('tag management', () => {
  it('counts case-insensitively, renames, merges and deletes without touching postings', async () => {
    const {db,chk,sav} = await seeded();
    const id = await repo.addEntry(db,{type:'expense',accountId:chk,categoryId:'sys-groceries',amountMinor:999,date:'2026-02-01',notes:'Keep me',tags:['Trip','Work','Other']});
    const transfer = await repo.addTransfer(db,{fromAccountId:chk,toAccountId:sav,date:'2026-02-01',amountMinor:500,tags:['trip']});
    const postings = await db.postings.toArray();
    const before = await db.entries.toArray();
    expect(tagUsage(before)[0]?.count).toBe(2);
    await expect(changeTags(db,{kind:'rename',source:'Trip',target:'work'},before)).rejects.toThrow(/Merge/);
    await changeTags(db,{kind:'rename',source:'Trip',target:'Travel'},before);
    expect((await db.entries.get(transfer))?.tags).toEqual(['Travel']);
    await changeTags(db,{kind:'merge',source:'Travel',target:'Work'},await db.entries.toArray());
    expect((await db.entries.get(id))?.tags).toEqual(['Work','Other']);
    await changeTags(db,{kind:'delete',source:'work'},await db.entries.toArray());
    expect(await db.entries.get(id)).toMatchObject({tags:['Other'],notes:'Keep me'});
    expect((await db.entries.get(transfer))?.tags).toBeUndefined();
    expect(await db.entries.count()).toBe(before.length);
    expect(await db.postings.toArray()).toEqual(postings);
  });

  it('cleans only unused tags and refuses a stale cleanup after restore',async()=>{
    const {db,chk} = await seeded();
    const draft = {type:'expense' as const,accountId:chk,categoryId:'sys-groceries',amountMinor:100,date:'2026-01-01'};
    await repo.addEntry(db,{...draft,tags:['Work']});
    const id = await repo.addEntry(db,{...draft,tags:['work','Old']});
    await repo.deleteEntry(db,id);
    const preview = await db.entries.toArray();
    await repo.restoreEntries(db,[id]);
    await expect(changeTags(db,{kind:'cleanup'},preview)).rejects.toThrow(/Tags changed/);
    await repo.deleteEntry(db,id);
    await changeTags(db,{kind:'cleanup'},await db.entries.toArray());
    await repo.restoreEntries(db,[id]);
    expect((await db.entries.get(id))?.tags).toEqual(['work']);
  });
});

it('validates purchases, transfers and partial refunds without reading the entire journal', async () => {
  const { db, chk, sav } = await seeded();
  const entries = vi.spyOn(db.entries, 'toArray');
  const postings = vi.spyOn(db.postings, 'toArray');
  const expense = { type: 'expense' as const, accountId: chk, amountMinor: 1000, categoryId: 'sys-dining', date: '2026-03-01' };
  const purchase = await repo.addEntry(db, expense);
  await repo.addTransfer(db, { fromAccountId: chk, toAccountId: sav, amountMinor: 500, date: expense.date });
  const refund = { ...expense, type: 'refund' as const, refundOfId: purchase, amountMinor: 600 };
  const first = await repo.addEntry(db, refund);
  await expect(repo.addEntry(db, refund)).rejects.toThrow(/original purchase/);
  await expect(repo.updateEntry(db, purchase, { ...expense, amountMinor: 500 })).rejects.toThrow(/refunds/i);
  await repo.updateEntry(db, first, { ...refund, amountMinor: 400 });
  await repo.addEntry(db, refund);
  expect(entries).not.toHaveBeenCalled();
  expect(postings).not.toHaveBeenCalled();
});
