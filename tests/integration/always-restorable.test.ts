import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackupDataError, createBackup, createCheckedBackup, readBackup, readData } from '@/data/backup';
import { PocketLedgerDB } from '@/data/db';
import { newConnection, setConnection } from '@/data/google';
import { saveHolding } from '@/data/holdings';
import * as plans from '@/data/plans';
import { saveRule } from '@/data/recurring';
import * as repo from '@/data/repo';
import { getSafetySnapshot, rehearseRestore, restoreWithSafetyCopy, undoFromSafetySnapshot } from '@/data/safety';
import { adoptSheet, keepLocalVersion, startSync, syncNow, takeRemoteVersion } from '@/data/sync';
import type { AccountType } from '@/domain/types';
import type { AccountInput } from '@/domain/validation';
import { loadAppsScript, type FakeScript } from '../fakes/appsScript';

const TODAY = '2026-12-20';
const dbs: PocketLedgerDB[] = [];
async function freshDb() {
  const db = new PocketLedgerDB(`restorable-${crypto.randomUUID()}`);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });

const input = (accountType: AccountType, extra: Partial<AccountInput> = {}): AccountInput => ({ name: accountType, accountType, currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01', ...extra });
const buy = (accountId: string, extra = {}) => ({ type: 'expense' as const, accountId, amountMinor: 1_000, date: '2026-12-01', categoryId: 'sys-dining', ...extra });
const holding = (accountId: string) => ({ accountId, name: 'Fund', unitsMicro: 1_000_000, costMinor: 100, valueMinor: 120, valueDate: TODAY });
const rule = (accountId: string, extra = {}) => ({ name: 'Rent', kind: 'expense' as const, accountId, amountMinor: 5_000, categoryId: 'sys-housing', frequency: 'monthly' as const, startDate: '2026-12-01', ...extra });
const statement = (accountId: string) => ({ accountId, statementDate: '2026-12-01', statementBalanceMinor: 100, minimumPaymentMinor: 10, dueDate: '2026-12-25' });

/** The device's data survives backup, restore and undo exactly. */
async function survives(db: PocketLedgerDB) {
  const check = await readBackup(JSON.stringify(await createCheckedBackup(db, 'test')));
  if (!check.ok) throw Error(check.errors.join(' '));
  const before = await readData(db);
  const other = await freshDb();
  await restoreWithSafetyCopy(other, check.backup, 'test');
  const { settings: _a, ...restored } = await readData(other);
  const { settings: _b, ...original } = before;
  expect(restored).toEqual(original);
  await restoreWithSafetyCopy(db, check.backup, 'test');
  await undoFromSafetySnapshot(db);
}

describe('account edits that would strand linked records are refused', () => {
  it('keeps the currency while anything uses it, even in Recently deleted', async () => {
    const db = await freshDb();
    const id = await repo.createAccount(db, input('checking'));
    const eur = input('checking', { currencyCode: 'EUR' });
    const entry = await repo.addEntry(db, buy(id));
    await repo.deleteEntry(db, entry);
    await expect(repo.updateAccount(db, id, eur)).rejects.toThrow(/Recently deleted/);
    await repo.purgeDeleted(db);
    const r = await saveRule(db, rule(id), { today: TODAY });
    await expect(repo.updateAccount(db, id, eur)).rejects.toThrow(/recurring rules/);
    await db.recurring.delete(r);
    const goal = await plans.saveGoal(db, { name: 'Trip', targetMinor: 100, currencyCode: 'USD', accountId: id });
    await expect(repo.updateAccount(db, id, eur)).rejects.toThrow(/savings goals/);
    await plans.deleteGoal(db, goal);
    await repo.updateAccount(db, id, eur);
    expect((await db.accounts.get(id))!.currencyCode).toBe('EUR');
    await survives(db);
  });
  it('keeps the type while holdings, statements, goals or income need it', async () => {
    const db = await freshDb();
    const inv = await repo.createAccount(db, input('investment'));
    await saveHolding(db, holding(inv), { today: TODAY });
    await expect(repo.updateAccount(db, inv, input('checking'))).rejects.toThrow(/holdings/);
    const card = await repo.createAccount(db, input('credit_card'));
    await repo.saveStatement(db, statement(card));
    await expect(repo.updateAccount(db, card, input('personal_loan'))).rejects.toThrow(/statements/);
    const chk = await repo.createAccount(db, input('checking'));
    const goal = await plans.saveGoal(db, { name: 'Trip', targetMinor: 100, currencyCode: 'USD', accountId: chk });
    await expect(repo.updateAccount(db, chk, input('credit_card'))).rejects.toThrow(/Trip/);
    await plans.deleteGoal(db, goal);
    await saveRule(db, rule(chk, { kind: 'income', categoryId: 'sys-salary' }), { today: TODAY });
    await expect(repo.updateAccount(db, chk, input('credit_card'))).rejects.toThrow(/Recurring income/);
    // Ordinary edits are unaffected.
    await repo.updateAccount(db, inv, input('investment', { name: 'Broker' }));
    await repo.updateAccount(db, chk, input('savings'));
    await survives(db);
  });
});

it('data already affected by older versions can still be backed up, restored and undone', async () => {
  const db = await freshDb();
  const make = (t: AccountType) => repo.createAccount(db, input(t));
  const [inv, card, chk, sav, trash] = [await make('investment'), await make('credit_card'), await make('checking'), await make('savings'), await make('cash')];
  await saveHolding(db, holding(inv), { today: TODAY });
  await repo.saveStatement(db, statement(card));
  await plans.saveGoal(db, { name: 'Trip', targetMinor: 100, currencyCode: 'USD', accountId: sav });
  await saveRule(db, rule(chk, { kind: 'income', categoryId: 'sys-salary' }), { today: TODAY });
  await saveRule(db, rule(inv, { kind: 'transfer', categoryId: null, toAccountId: sav }), { today: TODAY });
  const gone = await repo.addEntry(db, buy(trash));
  await repo.deleteEntry(db, gone);
  // What the old edit screen allowed.
  await db.accounts.update(inv, { accountType: 'checking' });
  await db.accounts.update(card, { accountType: 'personal_loan' });
  await db.accounts.update(chk, { accountType: 'credit_card' });
  await db.accounts.update(sav, { currencyCode: 'EUR' });
  await db.accounts.update(trash, { currencyCode: 'EUR' });
  await survives(db);
  // The trashed entry still can't come back in the wrong currency.
  await expect(repo.restoreEntries(db, [gone])).rejects.toThrow(/currency/);
});

it('leftovers of a deleted account: holdings are dropped, a rule is named so it can be fixed', async () => {
  const db = await freshDb();
  const inv = await repo.createAccount(db, input('investment'));
  await saveHolding(db, holding(inv), { today: TODAY });
  await db.accounts.delete(inv);
  const check = await readBackup(JSON.stringify(await createBackup(db, 'test')));
  expect(check.ok && check.backup.data.holdings).toEqual([]);
  const chk = await repo.createAccount(db, input('checking'));
  await saveRule(db, rule(chk), { today: TODAY });
  await db.accounts.delete(chk);
  const failed = createCheckedBackup(db, 'test');
  await expect(failed).rejects.toBeInstanceOf(BackupDataError);
  await expect(failed).rejects.toThrow(/“Rent” uses an account that no longer exists/);
});

it('a real refund of a sample purchase survives removing the sample data', async () => {
  const db = await freshDb();
  const sample = await repo.createAccount(db, input('checking'), { isSample: true });
  const mine = await repo.createAccount(db, input('cash'));
  const purchase = await repo.addEntry(db, buy(sample));
  const refund = await repo.addEntry(db, { ...buy(mine), type: 'refund', refundOfId: purchase });
  await repo.removeSampleData(db);
  await repo.deleteEntry(db, refund);
  await repo.restoreEntries(db, [refund]);
  expect(await db.entries.get(refund)).toMatchObject({ refundOfId: null });
  await survives(db);
  // Left behind by an older version: the backup still opens, keeping the refund.
  await db.entries.update(refund, { refundOfId: 'removed' });
  const check = await readBackup(JSON.stringify(await createBackup(db, 'test')));
  expect(check.ok && check.backup.data.entries.find((e) => e.id === refund)).toMatchObject({ refundOfId: null });
});

it('a purchase can’t shrink below, move past or change currency from its refunds', async () => {
  const db = await freshDb();
  const chk = await repo.createAccount(db, input('checking'));
  const eur = await repo.createAccount(db, input('cash', { currencyCode: 'EUR' }));
  const id = await repo.addEntry(db, buy(chk));
  const refund = await repo.addEntry(db, { ...buy(chk), type: 'refund', refundOfId: id, amountMinor: 600, date: '2026-12-05' });
  await expect(repo.updateEntry(db, id, buy(chk, { amountMinor: 599 }))).rejects.toThrow(/refunds/);
  await expect(repo.updateEntry(db, id, buy(chk, { date: '2026-12-06' }))).rejects.toThrow(/dated earlier/);
  await expect(repo.updateEntry(db, id, buy(eur))).rejects.toThrow(/another currency/);
  await repo.updateEntry(db, id, buy(chk, { amountMinor: 600, date: '2026-12-05' }));
  await repo.deleteEntry(db, refund);
  await repo.updateEntry(db, id, buy(chk, { amountMinor: 1 }));
});

describe('one phone deletes an account the other still uses', () => {
  const SECRET = 'K7Q2-9XMB-4TRW-HZ8C-1NPV-6DGS-3JFE-0YAK-5WMT-8RQB-2CXZ-7HNP-4VGD';
  async function device(label: string, script: FakeScript) {
    const db = await freshDb();
    const conn = await newConnection('https://script.google.com/macros/s/AKfycbx_TEST_deployment_id_123/exec', SECRET, label);
    await setConnection(db, conn);
    const f = { fetchImpl: script.fetch };
    return { db, conn, f, sync: () => syncNow(db, f) };
  }
  async function pair() {
    const script = loadAppsScript(SECRET);
    const a = await device('A', script);
    const b = await device('B', script);
    const x = await repo.createAccount(a.db, input('investment', { openingBalanceMinor: 500 }));
    const keep = await repo.createAccount(a.db, input('checking'));
    await startSync(a.db, a.conn, a.f);
    await startSync(b.db, b.conn, b.f);
    await adoptSheet(b.db, b.conn, b.f);
    return { a, b, x, keep };
  }
  it.each(['entry', 'holding', 'rule'])('with a new %s: asks, and everything else keeps syncing', async (kind) => {
    const { a, b, x, keep } = await pair();
    await repo.deleteAccount(a.db, x, { withEntries: true });
    const other = await repo.addEntry(a.db, buy(keep));
    await a.sync();
    if (kind === 'entry') await repo.addEntry(b.db, buy(x));
    if (kind === 'holding') await saveHolding(b.db, holding(x), { today: TODAY });
    if (kind === 'rule') await saveRule(b.db, rule(x), { today: TODAY });
    const mine = await repo.addEntry(b.db, buy(keep, { amountMinor: 77 }));
    expect((await b.sync()).conflicts).toBe(1);
    expect(await b.db.entries.get(other)).toBeTruthy();
    expect((await b.db.syncConflicts.toArray())[0]).toMatchObject({ id: x, remote: { del: true } });
    await survives(b.db);
    // The other phone gets the rest, and nothing that needs the deleted account.
    expect((await a.sync()).conflicts).toBe(0);
    expect(await a.db.entries.get(mine)).toBeTruthy();
    const key = (await b.db.syncConflicts.toArray())[0]!.key;
    await expect(takeRemoteVersion(b.db, key)).rejects.toThrow(/still use this/);
    expect(await b.db.syncConflicts.count()).toBe(1);
    // Keeping it brings the account back everywhere.
    await keepLocalVersion(b.db, key, b.f);
    expect((await b.sync()).conflicts).toBe(0);
    expect((await a.sync()).conflicts).toBe(0);
    expect(await a.db.accounts.get(x)).toBeTruthy();
    await survives(a.db);
  });
  it('when the new entry arrives first, the phone that deleted the account is asked', async () => {
    const { a, b, x } = await pair();
    const id = await repo.addEntry(b.db, buy(x));
    await b.sync();
    await repo.deleteAccount(a.db, x, { withEntries: true });
    expect((await a.sync()).conflicts).toBe(1);
    const c = (await a.db.syncConflicts.toArray())[0]!;
    expect(c).toMatchObject({ id, localJson: null });
    await survives(a.db);
    await keepLocalVersion(a.db, c.key, a.f);
    await a.sync();
    expect((await b.sync()).conflicts).toBe(0);
    expect(await b.db.accounts.get(x)).toBeUndefined();
    await survives(b.db);
  });
});

it('rehearses in isolation and rolls back interrupted replacements including the prior undo copy', async () => {
  const db = await freshDb();
  const accountId = await repo.createAccount(db, input('checking'));
  const backup = await createCheckedBackup(db, 'test');
  await repo.addEntry(db, buy(accountId));
  await restoreWithSafetyCopy(db, backup, 'prior copy');
  await repo.addEntry(db, buy(accountId, { amountMinor: 3500 }));
  const before = await readData(db);
  const undo = await getSafetySnapshot(db);
  await rehearseRestore(backup);
  expect(await readData(db)).toEqual(before);
  const write = vi.spyOn(db.postings, 'bulkAdd').mockRejectedValueOnce(new Error('Interrupted restore'));
  try {
    await expect(restoreWithSafetyCopy(db, backup, 'interrupted')).rejects.toThrow('Interrupted restore');
  } finally {
    write.mockRestore();
  }
  expect(await readData(db)).toEqual(before);
  expect(await getSafetySnapshot(db)).toEqual(undo);
  await undoFromSafetySnapshot(db);
  expect((await readData(db)).postings.some(p => p.amountMinor === 1000)).toBe(true);
});
