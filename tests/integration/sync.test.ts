import { restoreWithSafetyCopy } from '@/data/safety';
import { recoverDiscarded } from '@/data/sync';
import { receiptRecoveryFile, restoreReceiptFile, saveWithReceipt, auditReceipts, prepareUpload, tryUpload, queueReceipt, queuePrefix, flushReceipts, downloadReceipt, ReceiptPasswordRequired } from "@/data/receiptDrive";
import { driveBackupNow, listDriveBackups, downloadDriveBackup, openDriveBackup, setBackupPassword, patchDriveState } from "@/data/driveBackup";
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import * as plans from '@/data/plans';
import { readData } from '@/data/backup';
import { newConnection, setConnection, ScriptError, type Connection } from '@/data/google';
import { getSafetySnapshot } from '@/data/safety';
import { getSyncState, keepLocalVersion, pendingCount, replaceSheet, startSync, syncNow, SyncIntegrityError, takeRemoteVersion, adoptSheet } from '@/data/sync';
import { localRecords } from '@/data/syncModel';
import { checkBooks } from '@/domain/journal';
import { periodContaining } from '@/domain/dates';
import { periodSummary } from '@/domain/reports';
import { balancesByAccount } from '@/domain/ledger';
import { loadAppsScript, type FakeScript } from '../fakes/appsScript';

const SECRET = 'K7Q2-9XMB-4TRW-HZ8C-1NPV-6DGS-3JFE-0YAK-5WMT-8RQB-2CXZ-7HNP-4VGD';
const URL = 'https://script.google.com/macros/s/AKfycbx_TEST_deployment_id_123/exec';

let n = 0;
const dbs: PocketLedgerDB[] = [];
async function freshDb() {
  const db = new PocketLedgerDB(`sync-${Date.now()}-${++n}`);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const db of dbs.splice(0)) await db.delete();
});

async function device(label: string, script: FakeScript) {
  const db = await freshDb();
  const conn: Connection = await newConnection(URL, SECRET, label);
  await setConnection(db, conn);
  const f = { fetchImpl: script.fetch };
  return { db, conn, f, sync: (o: Parameters<typeof syncNow>[1] = {}) => syncNow(db, { ...f, ...o }) };
}

async function withData(db: PocketLedgerDB) {
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 250_000, openingDate: '2026-01-01' });
  const card = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -12_000, openingDate: '2026-01-01', debt: { last4: '4242', creditLimits: [{ effectiveDate: '2026-01-01', limitMinor: 500_000 }] } });
  const groceries = await repo.addEntry(db, { type: 'expense', accountId: card, amountMinor: 6_000, date: '2026-12-02', merchant: '=HYPERLINK("http://x")', splits: [{ categoryId: 'sys-groceries', amountMinor: 4_000 }, { categoryId: 'sys-household', amountMinor: 2_000 }] });
  const pay = await repo.addTransfer(db, { fromAccountId: chk, toAccountId: card, amountMinor: 12_000, date: '2026-12-20' });
  await repo.addEntry(db, { type: 'income', accountId: chk, amountMinor: 300_000, date: '2026-12-01', categoryId: 'sys-salary' });
  await plans.saveBudget(db, { categoryId: 'sys-groceries', currencyCode: 'USD', period: 'monthly', amountMinor: 40_000 }, { today: '2026-12-13', prefs: { weekStartsOn: 0, monthStartDay: 1 } });
  await repo.updateSettings(db, { ownerName: 'Sai', theme: 'dark' });
  return { chk, card, groceries, pay };
}

const pushes = (s: FakeScript) => s.calls.filter((c) => c.action === 'push');
const pushedRecords = (s: FakeScript) => pushes(s).flatMap((c) => c.records as { tab: string; id: string; del: boolean }[]);
const dump = async (db: PocketLedgerDB) => {
  const d = await readData(db);
  const sort = <T extends { id: string }>(a: T[]) => [...a].sort((x, y) => x.id.localeCompare(y.id));
  return { accounts: sort(d.accounts), entries: sort(d.entries), postings: sort(d.postings), categories: sort(d.categories), budgets: sort(d.budgets), statements: sort(d.statements), goals: sort(d.goals) };
};
const rowsOf = (s: FakeScript, tab: string) => s.ss.tab(tab)?.records() ?? [];

describe('connecting a sheet', () => {
  it('uploads everything to an empty sheet, readable and with nothing a spreadsheet would run', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await withData(a.db);
    expect(await startSync(a.db, a.conn, a.f)).toBe('uploaded');
    expect(script.ss.getSheets().map((s) => s.getName()).sort()).toEqual(['Accounts', 'Budgets', 'Categories', 'Sheet1', 'Settings', 'Sync Metadata', 'Transactions'].sort());
    const tx = rowsOf(script, 'Transactions');
    expect(tx).toHaveLength(5); // 2 opening balances, purchase, payment, income
    const pay = tx.find((r) => r.Type === 'Transfer')!;
    expect(pay).toMatchObject({ Accounts: 'Checking → Visa', Amount: 120, Currency: 'USD', Removed: '' });
    expect(tx.find((r) => r.Categories === 'Groceries, Household')).toMatchObject({ Amount: 60, 'Merchant or payer': '=HYPERLINK("http://x")' });
    expect(script.ss.getSheets().flatMap((s) => s.formulas)).toEqual([]);
    // System columns are hidden and every row has a stable id and revision.
    const t = script.ss.tab('Transactions')!;
    const head = t.rows[0] as string[];
    expect([...t.hiddenCols].sort((x, y) => x - y)).toEqual(['_id', '_rev', '_base', '_device', '_updated', '_seq', '_json'].map((h) => head.indexOf(h) + 1));
    expect(tx.every((r) => typeof r._id === 'string' && /^r/.test(String(r._rev)))).toBe(true);
    expect(rowsOf(script, 'Settings')[0]).toMatchObject({ 'Your name': 'Sai' });
    expect(await pendingCount(a.db)).toBe(0);
    expect((await getSyncState(a.db)).sheetId).toMatch(/^s/);
  });

  it('a new device with no data of its own takes the sheet’s data, checked and identical', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const b = await device('Mac', script);
    expect(await startSync(b.db, b.conn, b.f)).toBe('confirm-download');
    expect(await b.db.accounts.count()).toBe(0); // nothing is downloaded until you confirm
    expect((await getSyncState(b.db)).hold).toMatchObject({ reason: 'download' });
    await adoptSheet(b.db, b.conn, b.f);
    expect(await dump(b.db)).toEqual(await dump(a.db));
    expect((await repo.getSettings(b.db)).ownerName).toBe('Sai');
    expect((await repo.getSettings(b.db)).theme).toBe('system'); // appearance stays per device
    expect(await pendingCount(b.db)).toBe(0);
    expect(await getSafetySnapshot(b.db)).toBeNull(); // nothing of its own to keep
  });

  it('asks you to choose when both the device and the sheet hold data, and either choice is complete', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const b = await device('Mac', script);
    const mine = await repo.createAccount(b.db, { name: 'Wallet', accountType: 'cash', currencyCode: 'USD', openingBalanceMinor: 5_000, openingDate: '2026-01-01' });
    expect(await startSync(b.db, b.conn, b.f)).toBe('choose');
    expect((await b.sync()).held).toMatchObject({ reason: 'choose' });
    expect(pushes(script).filter((p) => p.device === b.conn.deviceId)).toHaveLength(0);

    // "Use the sheet": B's own data is kept as a safety copy first.
    await adoptSheet(b.db, b.conn, b.f);
    expect(await dump(b.db)).toEqual(await dump(a.db));
    expect(await getSafetySnapshot(b.db)).toMatchObject({ counts: { accounts: 1 } });
    expect(await b.db.accounts.get(mine)).toBeUndefined();

    // "Use this device": the sheet then matches C exactly; A's records are marked removed, not erased.
    const c = await device('iPad', script);
    await repo.createAccount(c.db, { name: 'Wallet', accountType: 'cash', currencyCode: 'USD', openingBalanceMinor: 7_000, openingDate: '2026-01-01' });
    expect(await startSync(c.db, c.conn, c.f)).toBe('choose');
    await replaceSheet(c.db, c.conn, c.f);
    const accts = rowsOf(script, 'Accounts');
    expect(accts.filter((r) => r.Removed !== 'Yes').map((r) => r.Name)).toEqual(['Wallet']);
    expect(accts.filter((r) => r.Removed === 'Yes').map((r) => r.Name).sort()).toEqual(['Checking', 'Visa']);
    expect(await pendingCount(c.db)).toBe(0);
  });

  it('refuses to connect while sample data is present', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await repo.createAccount(a.db, { name: 'Demo', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 1_000, openingDate: '2026-01-01' }, { isSample: true });
    await expect(startSync(a.db, a.conn, a.f)).rejects.toThrow(/sample data/);
    expect(pushes(script)).toHaveLength(0);
  });
});

describe('keeping the sheet up to date', () => {
  async function connected() {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const ids = await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    script.calls.length = 0;
    return { script, a, ...ids };
  }

  it('sends only what changed, updates rows in place and never duplicates', async () => {
    const { script, a, chk, groceries } = await connected();
    expect(await pendingCount(a.db)).toBe(0);
    const coffee = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 450, date: '2026-12-13', categoryId: 'sys-dining' });
    expect(await pendingCount(a.db)).toBe(1);
    await a.sync();
    expect(pushedRecords(script).map((r) => [r.tab, r.id])).toEqual([['Transactions', coffee]]);
    script.calls.length = 0;
    await a.sync();
    expect(pushes(script)).toHaveLength(0); // nothing unchanged is uploaded

    await repo.updateEntry(a.db, groceries, { type: 'expense', accountId: (await a.db.postings.where('entryId').equals(groceries).filter((p) => p.ledgerKind === 'account').first())!.ledgerId, amountMinor: 7_000, date: '2026-12-02', categoryId: 'sys-groceries' });
    await a.sync();
    const tx = rowsOf(script, 'Transactions');
    expect(tx).toHaveLength(6);
    expect(tx.filter((r) => r._id === groceries)).toHaveLength(1);
    expect(tx.find((r) => r._id === groceries)).toMatchObject({ Amount: 70, Categories: 'Groceries' });
  });

  it('marks deletions instead of erasing rows', async () => {
    const { script, a, groceries } = await connected();
    await repo.deleteEntry(a.db, groceries);
    await a.sync();
    expect(rowsOf(script, 'Transactions').find((r) => r._id === groceries)).toMatchObject({ 'In trash': 'Yes', Removed: '' });
    await repo.purgeDeleted(a.db);
    await a.sync();
    expect(rowsOf(script, 'Transactions').find((r) => r._id === groceries)).toMatchObject({ Removed: 'Yes', Amount: 60 });
    expect(rowsOf(script, 'Transactions')).toHaveLength(5);
  });

  it('a retry after a lost reply is recognised, even if you edited again in between', async () => {
    const { script, a, chk } = await connected();
    const coffee = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 450, date: '2026-12-13', categoryId: 'sys-dining' });
    script.loseReplyWhen((b) => b.action === 'push');
    await expect(a.sync()).rejects.toBeInstanceOf(ScriptError);
    expect(rowsOf(script, 'Transactions').filter((r) => r._id === coffee)).toHaveLength(1); // the sheet got it
    expect(await pendingCount(a.db)).toBe(1); // this device doesn't know yet
    await a.sync();
    expect(rowsOf(script, 'Transactions').filter((r) => r._id === coffee)).toHaveLength(1);
    expect(await pendingCount(a.db)).toBe(0);

    // Lost reply, then another edit before the retry: no false conflict.
    await repo.updateEntry(a.db, coffee, { type: 'expense', accountId: chk, amountMinor: 500, date: '2026-12-13', categoryId: 'sys-dining' });
    script.loseReplyWhen((b) => b.action === 'push');
    await expect(a.sync()).rejects.toBeInstanceOf(ScriptError);
    await repo.updateEntry(a.db, coffee, { type: 'expense', accountId: chk, amountMinor: 550, date: '2026-12-13', categoryId: 'sys-dining' });
    const r = await a.sync();
    expect(r.conflicts).toBe(0);
    expect(rowsOf(script, 'Transactions').find((x) => x._id === coffee)).toMatchObject({ Amount: 5.5 });
  });

  it('preserves pending entries across a Wi-Fi login page and an HTTP failure, then sends once', async () => {
    const { script, a, chk } = await connected();
    const id = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 900, date: '2026-12-13', categoryId: 'sys-dining' });
    const before = await getSyncState(a.db);
    await expect(a.sync({ fetchImpl: async () => new Response('<html>Sign in</html>') }))
      .rejects.toMatchObject({ code: 'network', transient: true });
    await expect(a.sync({ fetchImpl: async () => Response.json({ ok: true }, { status: 503 }) }))
      .rejects.toMatchObject({ code: 'busy', transient: true });
    expect((await getSyncState(a.db)).lastSuccessAt).toBe(before.lastSuccessAt);
    expect(await pendingCount(a.db)).toBeGreaterThan(0);
    await a.sync();
    expect(rowsOf(script, 'Transactions').filter((r) => r._id === id)).toHaveLength(1);
    expect(await pendingCount(a.db)).toBe(0);
  });

  it('keeps working offline and catches up when the connection returns', async () => {
    const { script, a, chk } = await connected();
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    const id = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 900, date: '2026-12-13', categoryId: 'sys-dining' });
    await expect(a.sync()).rejects.toMatchObject({ code: 'offline' });
    expect(await a.db.entries.get(id)).toBeDefined();
    expect(script.calls).toHaveLength(0);
    vi.unstubAllGlobals();
    await a.sync();
    expect(rowsOf(script, 'Transactions').some((r) => r._id === id)).toBe(true);
  });

  it('pauses before removing many records from the sheet until you confirm', async () => {
    const { script, a, chk } = await connected();
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push(await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 100 + i, date: '2026-12-10', categoryId: 'sys-dining' }));
    await a.sync();
    for (const id of ids) await repo.deleteEntry(a.db, id);
    await repo.purgeDeleted(a.db);
    const r = await a.sync();
    expect(r.held).toEqual({ reason: 'deletes', count: 12 });
    expect(rowsOf(script, 'Transactions').filter((x) => x.Removed === 'Yes')).toHaveLength(0);
    await a.sync({ confirmDeletes: true });
    expect(rowsOf(script, 'Transactions').filter((x) => x.Removed === 'Yes')).toHaveLength(12);
    expect((await getSyncState(a.db)).hold).toBeNull();
  });
});

describe('two devices', () => {
  async function pair() {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const ids = await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const b = await device('Mac', script);
    expect(await startSync(b.db, b.conn, b.f)).toBe('confirm-download');
    await adoptSheet(b.db, b.conn, b.f);
    return { script, a, b, ...ids };
  }
  it('protects items from stale drafts and legacy sync edits but accepts explicit removal', async () => {
    const { a, b, chk } = await pair();
    const draft = { type: 'expense' as const, accountId: chk, date: '2026-12-13', amountMinor: 450 };
    const categoryId = 'sys-dining';
    const note = 'Item 1: Tea\nTags: Work';
    const id = await repo.addEntry(a.db, { ...draft, splits: [{ categoryId, amountMinor: 450, note }] });
    await a.sync();
    await b.sync();
    await expect(repo.updateEntry(b.db, id, { ...draft, categoryId })).rejects.toThrow();
    await b.db.postings.where('entryId').equals(id).modify({ memo: null });
    await b.sync();
    await a.sync();
    expect(await a.db.syncConflicts.count()).toBe(1);
    expect((await a.db.postings.where('entryId').equals(id).toArray()).some(p => p.memo === note)).toBe(true);
    await repo.updateEntry(a.db, id, { ...draft, categoryId, removeItems: true });
    expect((await a.db.entries.get(id))?.itemsRemoved).toBe(true);
  });


  it('keeps concurrent budget edits until resolution and preserves the prior monthly limit', async () => {
    const { a, b } = await pair();
    const original = (await a.db.budgets.toArray())[0]!;
    const opts = { id: original.id, today: '2027-01-10', prefs: { weekStartsOn: 0, monthStartDay: 1 } };
    await plans.saveBudget(a.db, { ...original, amountMinor: 45_000 }, opts);
    await plans.saveBudget(b.db, { ...original, amountMinor: 50_000 }, opts);
    await a.sync();
    expect((await b.sync()).conflicts).toBe(1);
    expect((await b.db.budgets.get(original.id))?.amounts.at(-1)?.amountMinor).toBe(50_000);
    const conflict = (await b.db.syncConflicts.toArray())[0]!;
    await keepLocalVersion(b.db, conflict.key, b.f);
    await a.sync();
    expect((await a.db.budgets.get(original.id))?.amounts).toEqual([
      { effectiveFrom: '2026-12-01', amountMinor: 40_000 },
      { effectiveFrom: '2027-01-01', amountMinor: 50_000 },
    ]);
    expect(await dump(a.db)).toEqual(await dump(b.db));
  });

  it('changes flow both ways and the books stay identical and balanced', async () => {
    const { a, b, chk, card } = await pair();
    const x = await repo.addEntry(a.db, { type: 'expense', accountId: card, amountMinor: 2_500, date: '2026-12-14', categoryId: 'sys-dining' });
    await a.sync();
    expect((await b.sync()).pulled).toBe(1);
    expect(await b.db.entries.get(x)).toBeDefined();
    const y = await repo.addTransfer(b.db, { fromAccountId: chk, toAccountId: card, amountMinor: 2_500, date: '2026-12-15' });
    await repo.updateSettings(b.db, { ownerName: 'Sai K' });
    await b.sync();
    await a.sync();
    expect(await a.db.entries.get(y)).toBeDefined();
    expect((await repo.getSettings(a.db)).ownerName).toBe('Sai K');
    expect(await dump(a.db)).toEqual(await dump(b.db));
    const sa = await repo.loadState(a.db), sb = await repo.loadState(b.db);
    expect(checkBooks(sb).ok).toBe(true);
    expect(balancesByAccount(sb)).toEqual(balancesByAccount(sa));
    // A card payment is a transfer: never counted as spending on either device.
    const dec = periodContaining('month', '2026-12-15');
    expect(periodSummary(sb, dec, 'USD')).toEqual(periodSummary(sa, dec, 'USD'));
    expect(periodSummary(sb, dec, 'USD').spending).toBe(6_000 + 2_500);
    expect(await pendingCount(a.db)).toBe(0);
    expect(await pendingCount(b.db)).toBe(0);
  });

  it('refreshes a stale conflict before either choice and saves the latest discarded edit', async () => {
    const { a, b, chk } = await pair();
    const draft = { type: 'expense' as const, accountId: chk, amountMinor: 1000, date: '2026-12-14', categoryId: 'sys-dining' };
    const id = await repo.addEntry(a.db, draft);
    await a.sync();
    await b.sync();
    await repo.updateEntry(a.db, id, { ...draft, description: 'Sheet edit' });
    await repo.updateEntry(b.db, id, { ...draft, description: 'Offline edit' });
    await a.sync();
    await b.sync();
    const original = (await b.db.syncConflicts.toArray())[0]!;
    await repo.updateEntry(b.db, id, { ...draft, description: 'Latest offline edit' });
    await expect(takeRemoteVersion(b.db, original.key, original)).rejects.toThrow(/changed/);
    expect((await b.db.entries.get(id))?.description).toBe('Latest offline edit');
    await expect(keepLocalVersion(b.db, original.key, { ...b.f, reviewed: original })).rejects.toThrow(/changed/);
    const refreshed = (await b.db.syncConflicts.get(original.key))!;
    expect(refreshed.localJson).toContain('Latest offline edit');
    await takeRemoteVersion(b.db, refreshed.key, refreshed);
    expect((await b.db.entries.get(id))?.description).toBe('Sheet edit');
    expect((await b.db.syncHistory.toArray()).some(row => row.recovery?.discardedJson === refreshed.localJson)).toBe(true);
  });

  it('a record changed on both devices becomes a conflict with both versions kept', async () => {
    const { script, a, b, chk } = await pair();
    const id = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 1_000, date: '2026-12-14', categoryId: 'sys-dining', description: 'Lunch' });
    await a.sync();
    await b.sync();
    await repo.updateEntry(a.db, id, { type: 'expense', accountId: chk, amountMinor: 1_200, date: '2026-12-14', categoryId: 'sys-dining', description: 'Lunch (A)' });
    await repo.updateEntry(b.db, id, { type: 'expense', accountId: chk, amountMinor: 1_500, date: '2026-12-14', categoryId: 'sys-dining', description: 'Lunch (B)' });
    await a.sync();
    const r = await b.sync();
    expect(r.conflicts).toBe(1);
    // Nothing was overwritten either way.
    expect((await b.db.entries.get(id))?.description).toBe('Lunch (B)');
    expect(rowsOf(script, 'Transactions').find((x) => x._id === id)).toMatchObject({ Description: 'Lunch (A)' });
    const c = (await b.db.syncConflicts.toArray())[0]!;
    expect(JSON.parse(c.localJson!).entry.description).toBe('Lunch (B)');
    expect(JSON.parse(c.remote.json!).entry.description).toBe('Lunch (A)');
    expect(c.remote.device).toBe(a.conn.deviceId);
    // Other changes keep syncing meanwhile.
    const other = await repo.addEntry(b.db, { type: 'expense', accountId: chk, amountMinor: 300, date: '2026-12-15', categoryId: 'sys-dining' });
    await b.sync();
    expect(rowsOf(script, 'Transactions').some((x) => x._id === other)).toBe(true);

    // You choose B's version: the sheet and then A follow.
    await keepLocalVersion(b.db, c.key, b.f);
    expect(await b.db.syncConflicts.count()).toBe(0);
    expect(rowsOf(script, 'Transactions').find((x) => x._id === id)).toMatchObject({ Description: 'Lunch (B)', Amount: 15 });
    await a.sync();
    expect((await a.db.entries.get(id))?.description).toBe('Lunch (B)');
    expect(await dump(a.db)).toEqual(await dump(b.db));
  });

  it('“use the sheet’s version” applies it here; a deletion against an edit is a conflict too', async () => {
    const { a, b, chk } = await pair();
    const id = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 1_000, date: '2026-12-14', categoryId: 'sys-dining', description: 'Lunch' });
    await a.sync();
    await b.sync();
    await repo.deleteEntry(a.db, id);
    await repo.purgeDeleted(a.db);
    await repo.updateEntry(b.db, id, { type: 'expense', accountId: chk, amountMinor: 1_500, date: '2026-12-14', categoryId: 'sys-dining', description: 'Lunch (B)' });
    await a.sync();
    await b.sync();
    const c = (await b.db.syncConflicts.toArray())[0]!;
    expect(c.remote.del).toBe(true);
    await takeRemoteVersion(b.db, c.key);
    expect(await b.db.entries.get(id)).toBeUndefined();
    expect(await b.db.postings.where('entryId').equals(id).count()).toBe(0);
    expect(checkBooks(await repo.loadState(b.db)).ok).toBe(true);
    expect(await pendingCount(b.db)).toBe(0);
  });

  it('refuses changes from the sheet that would unbalance the books, changing nothing here', async () => {
    const { script, a, b, chk } = await pair();
    const id = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 1_000, date: '2026-12-14', categoryId: 'sys-dining' });
    await a.sync();
    await b.sync();
    const before = await dump(b.db);
    // Someone edits the sheet's copy so the lines no longer balance.
    const t = script.ss.tab('Transactions')!;
    const head = t.rows[0] as string[];
    const row = t.rows.find((r) => r[head.indexOf('_id')] === id)!;
    const rec = JSON.parse(String(row[head.indexOf('_json')]));
    rec.lines[0].amountMinor += 1;
    row[head.indexOf('_json')] = JSON.stringify(rec);
    row[head.indexOf('_rev')] = 'rtampered000001';
    const seq = Number(script.props.get('seq')) + 1;
    script.props.set('seq', String(seq));
    row[head.indexOf('_seq')] = seq;
    await expect(b.sync()).rejects.toBeInstanceOf(SyncIntegrityError);
    expect(await dump(b.db)).toEqual(before);
  });

  it('a damaged row in the sheet is kept as a conflict, never applied, and can be fixed from this device', async () => {
    const { script, a, b, chk } = await pair();
    const id = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 1_000, date: '2026-12-14', categoryId: 'sys-dining' });
    await a.sync();
    await b.sync();
    const t = script.ss.tab('Transactions')!;
    const head = t.rows[0] as string[];
    const row = t.rows.find((r) => r[head.indexOf('_id')] === id)!;
    row[head.indexOf('_json')] = '{"entry": broken';
    row[head.indexOf('_rev')] = 'rdamaged0000001';
    const seq = Number(script.props.get('seq')) + 1;
    script.props.set('seq', String(seq));
    row[head.indexOf('_seq')] = seq;
    expect((await b.sync()).conflicts).toBe(1);
    const c = (await b.db.syncConflicts.toArray())[0]!;
    expect(c.remote.damaged).toBe(true);
    await expect(takeRemoteVersion(b.db, c.key)).rejects.toThrow(/damaged/);
    await keepLocalVersion(b.db, c.key, b.f);
    await a.sync();
    expect(localRecords(await readData(a.db)).get(`Transactions|${id}`)?.json).toBe(localRecords(await readData(b.db)).get(`Transactions|${id}`)?.json);
  });
});

describe('connecting: telling the likely problem apart', () => {
  it('recognises the PocketLedger script, another script, and a page that isn’t one', async () => {
    const { identifyScript } = await import('@/data/google');
    const script = loadAppsScript(SECRET);
    expect(await identifyScript(URL, script.fetch)).toEqual({ kind: 'pocketledger', version: 3, setup: 'ready' });
    expect(await identifyScript(URL, loadAppsScript(null).fetch)).toEqual({ kind: 'pocketledger', version: 3, setup: 'needed' });
    const workClock = (async () => ({ json: async () => ({ ok: true }) }) as Response) as typeof fetch;
    expect(await identifyScript(URL, workClock)).toEqual({ kind: 'other' });
    const html = (async () => ({ json: async () => { throw new SyntaxError('Unexpected token <'); } }) as unknown as Response) as typeof fetch;
    expect(await identifyScript(URL, html)).toEqual({ kind: 'unknown' });
    expect(script.calls.every((c) => !('secret' in c))).toBe(true); // the check never sends the secret
  });

  it('ignores spaces pasted around the secret, and reports a real mismatch clearly', async () => {
    const script = loadAppsScript(SECRET);
    // Spaces, dashes and lower case don't matter; a different secret is refused.
    const ok = await newConnection(URL, `  ${SECRET.toLowerCase().replace(/-/g, ' ')}\n`, 'iPhone');
    await expect(startSync((await freshDb()), ok, { fetchImpl: script.fetch })).resolves.toBe('uploaded');
    const wrong = await newConnection(URL, SECRET.replace('K7Q2', 'K7Q3'), 'iPhone');
    await expect(startSync((await freshDb()), wrong, { fetchImpl: script.fetch })).rejects.toMatchObject({ code: 'unauthorized' });
  });
});

describe('compressed Drive receipts', () => {
  const pages = ['data:image/jpeg;base64,/9j/AAAA', 'data:image/jpeg;base64,/9j/BBBB'];
  const password = 'long-password';
  async function setup() {
    const script = loadAppsScript(SECRET);
    const a = await device('A', script);
    const { chk } = await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    await setBackupPassword(a.db, password, 100_000);
    await patchDriveState(a.db, { enabled: true });
    const item = await prepareUpload(a.db, pages);
    const ref = 'drive1:' + item.sha256;
    const save = () => repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 500, date: '2026-12-02', categoryId: 'sys-groceries', receiptRef: ref });
    return { script, a, item, ref, save, chk };
  }

  it('retries the same encrypted file after a lost reply and recovers on another device', async () => {
    const { script, a, item, ref, save } = await setup();
    script.loseReplyWhen(b => b.action === 'saveReceipt');
    await tryUpload(a.db, item, script.fetch);
    expect(script.calls.filter(b => b.action === 'saveReceipt')).toHaveLength(2);
    expect(script.drive.live()).toHaveLength(1);
    expect(script.drive.live()[0]?.content).not.toContain('data:image');
    const id = await save();
    await a.sync();
    expect(JSON.stringify(await readData(a.db))).not.toContain('data:image');
    expect(await downloadReceipt(a.db, ref, undefined, script.fetch)).toEqual(pages);
    const b = await device('B', script);
    expect(await startSync(b.db, b.conn, b.f)).toBe('confirm-download');
    await adoptSheet(b.db, b.conn, b.f);
    expect((await b.db.entries.get(id))?.receiptRef).toBe(ref);
    await expect(downloadReceipt(b.db, ref, undefined, script.fetch)).rejects.toThrow(ReceiptPasswordRequired);
    await expect(downloadReceipt(b.db, ref, 'wrong', script.fetch)).rejects.toThrow(ReceiptPasswordRequired);
    expect(await downloadReceipt(b.db, ref, password, script.fetch)).toEqual(pages);
    script.drive.live()[0]!.content = 'modified';
    await expect(downloadReceipt(b.db, ref, password, script.fetch)).rejects.toThrow();
  });

  it('keeps encrypted pages offline after two failures until a verified upload', async () => {
    const { script, a, item, ref, save } = await setup();
    const offline = vi.fn(async () => { throw new TypeError('offline'); });
    await expect(tryUpload(a.db, item, offline)).rejects.toThrow();
    expect(offline).toHaveBeenCalledTimes(2);
    await queueReceipt(a.db, item);
    await save();
    const key = queuePrefix + item.sha256;
    expect(JSON.stringify(await a.db.meta.get(key))).not.toContain('data:image');
    expect(await downloadReceipt(a.db, ref, undefined, offline)).toEqual(pages);
    const corrupt: typeof fetch = (...args) => {
      script.drive.corruptNextUpload = true;
      return script.fetch(...args);
    };
    await expect(flushReceipts(a.db, corrupt)).rejects.toThrow();
    expect(await a.db.meta.get(key)).toBeDefined();
    await flushReceipts(a.db, script.fetch);
    expect(await a.db.meta.get(key)).toBeUndefined();
    expect(await downloadReceipt(a.db, ref, undefined, script.fetch)).toEqual(pages);
  });

  it('rolls back a failed ledger write and resumes a committed upload after reopening', async () => {
    const { script, a, item, save } = await setup();
    await expect(saveWithReceipt(a.db, item, async () => {
      await save();
      throw new DOMException('Device full', 'QuotaExceededError');
    })).rejects.toThrow();
    expect(await a.db.meta.get(queuePrefix + item.sha256)).toBeUndefined();
    expect((await a.db.entries.toArray()).some(e => e.receiptRef)).toBe(false);
    await saveWithReceipt(a.db, item, save);
    a.db.close();
    await a.db.open();
    await Promise.all([flushReceipts(a.db, script.fetch), flushReceipts(a.db, script.fetch)]);
    expect(script.calls.filter(b => b.action === 'saveReceipt')).toHaveLength(1);
    expect(await a.db.meta.get(queuePrefix + item.sha256)).toBeUndefined();
  });

  it('finds duplicate, missing and unlinked files without deleting them', async () => {
    const { script, a, item, ref, save } = await setup();
    await queueReceipt(a.db, item);
    await flushReceipts(a.db, script.fetch);
    expect(script.drive.live()).toHaveLength(0);
    expect((await auditReceipts(a.db, script.fetch)).localOnly).toEqual([ref]);
    await tryUpload(a.db, item, script.fetch);
    const file = script.drive.live()[0]!;
    script.drive.files.set('extra', { ...file, id: 'extra' });
    expect(await auditReceipts(a.db, script.fetch)).toMatchObject({ duplicates: 1, unlinked: [ref] });
    expect(script.drive.live()).toHaveLength(2);
    await save();
    await flushReceipts(a.db, script.fetch);
    for (const f of script.drive.live()) f.trashed = true;
    expect((await auditReceipts(a.db, script.fetch)).missing).toEqual([ref]);
  });

  it('keeps a recoverable copy when Drive is full and retries after space is freed', async () => {
    const { script, a, item, ref, save } = await setup();
    await saveWithReceipt(a.db, item, save);
    const create = vi.spyOn(script.drive.Files, 'create').mockImplementation(() => {
      throw new Error('storageQuotaExceeded');
    });
    await expect(flushReceipts(a.db, script.fetch)).rejects.toThrow('Drive storage is full');
    expect(create).toHaveBeenCalledTimes(2);
    expect(await downloadReceipt(a.db, ref, undefined, script.fetch)).toEqual(pages);
    create.mockRestore();
    await flushReceipts(a.db, script.fetch);
    expect(await a.db.meta.get(queuePrefix + item.sha256)).toBeUndefined();
    expect(script.drive.live()).toHaveLength(1);
  });
  it('restores synced photos from a Drive backup after all browser data is erased', async () => {
    const { script, a, item, ref, save } = await setup();
    const id = await saveWithReceipt(a.db, item, save);
    await flushReceipts(a.db, script.fetch);
    await a.sync();
    await driveBackupNow(a.db, a.conn, { ...a.f, today: '2026-12-13' });
    await a.db.delete();
    const b = await device('Replacement', script);
    const list = await listDriveBackups(b.conn, script.fetch);
    const { text } = await downloadDriveBackup(b.conn, list.files[0]!.id, script.fetch);
    const check = await openDriveBackup(b.db, text, password);
    if (!check.ok) throw new Error(check.errors.join(' '));
    await restoreWithSafetyCopy(b.db, check.backup, 'Replacement device');
    expect((await b.db.entries.get(id))?.receiptRef).toBe(ref);
    expect(await downloadReceipt(b.db, ref, password, script.fetch)).toEqual(pages);
  });

  it('repairs a link synced before upload using only the matching encrypted file', async () => {
    const { script, a, item, ref, save } = await setup();
    await saveWithReceipt(a.db, item, save);
    await a.sync();
    const file = await receiptRecoveryFile(a.db, ref);
    const reader = new FileReader();
    const content = await new Promise<string>((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(file);
    });
    expect(content).not.toContain('data:image');
    await a.db.delete();
    const b = await device('Replacement', script);
    expect(await startSync(b.db, b.conn, b.f)).toBe('confirm-download');
    await adoptSheet(b.db, b.conn, b.f);
    expect((await auditReceipts(b.db, script.fetch)).missing).toEqual([ref]);
    await expect(restoreReceiptFile(b.db, ref, content + 'x', password)).rejects.toThrow(/match/);
    await expect(restoreReceiptFile(b.db, ref, content, 'bad')).rejects.toThrow(ReceiptPasswordRequired);
    expect(await b.db.meta.get(queuePrefix + item.sha256)).toBeUndefined();
    await restoreReceiptFile(b.db, ref, content, password);
    expect(await downloadReceipt(b.db, ref, password, script.fetch)).toEqual(pages);
    await setBackupPassword(b.db, 'new password here', 100_000);
    await patchDriveState(b.db, { enabled: true });
    await flushReceipts(b.db, script.fetch);
    expect((await auditReceipts(b.db, script.fetch)).missing).toEqual([]);
    expect(await downloadReceipt(b.db, ref, password, script.fetch)).toEqual(pages);
    expect(script.drive.live()).toHaveLength(1);
  });

  it('preserves both receipts across conflicting edits and restoring the discarded version', async () => {
    const { script, a, item, save, chk } = await setup();
    const id = await saveWithReceipt(a.db, item, save);
    await flushReceipts(a.db, script.fetch);
    await a.sync();
    const b = await device('B', script);
    await startSync(b.db, b.conn, b.f);
    await adoptSheet(b.db, b.conn, b.f);
    await setBackupPassword(b.db, password, 100_000);
    await patchDriveState(b.db, { enabled: true });
    async function edit(db: PocketLedgerDB, images: string[]) {
      const next = await prepareUpload(db, images);
      const receiptRef = 'drive1:' + next.sha256;
      await saveWithReceipt(db, next, () => repo.updateEntry(db, id, {
        type: 'expense', accountId: chk, amountMinor: 500, date: '2026-12-02', categoryId: 'sys-groceries', receiptRef,
      }));
      return receiptRef;
    }
    const left = await edit(a.db, pages.slice(0, 1));
    const right = await edit(b.db, pages.slice(1));
    await flushReceipts(a.db, script.fetch);
    await a.sync();
    expect((await b.sync()).conflicts).toBe(1);
    const conflict = (await b.db.syncConflicts.toArray())[0]!;
    await takeRemoteVersion(b.db, conflict.key);
    expect((await b.db.entries.get(id))?.receiptRef).toBe(left);
    expect(await downloadReceipt(b.db, left, password, script.fetch)).toEqual(pages.slice(0, 1));
    const history = (await b.db.syncHistory.toArray()).find(row => row.recovery?.id === id)!;
    expect(history.recovery?.discardedJson).toContain(right);
    await recoverDiscarded(b.db, history.id);
    expect((await b.db.entries.get(id))?.receiptRef).toBe(right);
    await flushReceipts(b.db, script.fetch);
    await b.sync();
    await a.sync();
    expect((await a.db.entries.get(id))?.receiptRef).toBe(right);
    expect(await downloadReceipt(a.db, right, password, script.fetch)).toEqual(pages.slice(1));
  });
});
