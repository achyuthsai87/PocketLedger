import { afterEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { PocketLedgerDB, SCHEMA_V1, SCHEMA_V3, SCHEMA_V4, SCHEMA_V5, SCHEMA_V6, SCHEMA_V2 } from '@/data/db';
import * as repo from '@/data/repo';
import { createBackup, readBackup, readData, restoreBackup } from '@/data/backup';
import { clearUpgradeSnapshot, DB_VERSION, readUpgradeSnapshot, snapshotBeforeUpgrade } from '@/data/upgradeSnapshot';
import { accountBalance, balancesByAccount } from '@/domain/ledger';
import { checkLedgerIntegrity } from '@/domain/validation';

let n = 0;
const names: string[] = [];
const dbs: PocketLedgerDB[] = [];
async function freshDb() {
  const name = `fix-${Date.now()}-${++n}`;
  names.push(name);
  const db = new PocketLedgerDB(name);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
  for (const name of names.splice(0)) await Dexie.delete(name);
  await clearUpgradeSnapshot();
});

async function seeded() {
  const db = await freshDb();
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
  const card = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -20_000, openingDate: '2026-01-01' });
  return { db, chk, card };
}

describe('restoring deleted entries is checked like adding them', () => {
  it('a refund can’t return before its purchase; in the right order both come back', async () => {
    const { db, card } = await seeded();
    const buy = await repo.addEntry(db, { type: 'expense', accountId: card, amountMinor: 5_000, date: '2026-12-02', categoryId: 'sys-shopping' });
    const refund = await repo.addEntry(db, { type: 'refund', accountId: card, amountMinor: 1_000, date: '2026-12-03', categoryId: 'sys-shopping', refundOfId: buy });
    await repo.deleteEntry(db, refund);
    await repo.deleteEntry(db, buy);
    await expect(repo.restoreEntries(db, [refund])).rejects.toThrow(/Restore the purchase/);
    expect((await db.entries.get(refund))?.deletedAt).toBeTruthy(); // nothing changed
    await repo.restoreEntries(db, [buy]);
    await repo.restoreEntries(db, [refund]);
    expect((await db.entries.get(refund))?.deletedAt).toBeNull();
    expect(checkLedgerIntegrity(await repo.loadState(db))).toEqual([]);
  });

  it('restoring a purchase and its refund together works, in one step', async () => {
    const { db, card } = await seeded();
    const buy = await repo.addEntry(db, { type: 'expense', accountId: card, amountMinor: 5_000, date: '2026-12-02', categoryId: 'sys-shopping' });
    const refund = await repo.addEntry(db, { type: 'refund', accountId: card, amountMinor: 1_000, date: '2026-12-03', categoryId: 'sys-shopping', refundOfId: buy });
    await repo.deleteEntry(db, refund);
    await repo.deleteEntry(db, buy);
    await repo.restoreEntries(db, [buy, refund]);
    expect(await db.entries.filter((e) => !!e.deletedAt).count()).toBe(0);
  });

  it('refuses a restore that would refund more than the purchase, and an entry that is gone', async () => {
    const { db, card } = await seeded();
    const buy = await repo.addEntry(db, { type: 'expense', accountId: card, amountMinor: 5_000, date: '2026-12-02', categoryId: 'sys-shopping' });
    const r1 = await repo.addEntry(db, { type: 'refund', accountId: card, amountMinor: 3_000, date: '2026-12-03', categoryId: 'sys-shopping', refundOfId: buy });
    await repo.deleteEntry(db, r1);
    await repo.addEntry(db, { type: 'refund', accountId: card, amountMinor: 3_000, date: '2026-12-04', categoryId: 'sys-shopping', refundOfId: buy });
    await expect(repo.restoreEntries(db, [r1])).rejects.toThrow(/more than the purchase/);
    await expect(repo.restoreEntries(db, ['nope'])).rejects.toThrow(/no longer exists/);
  });

  it('an ordinary delete then undo still works and leaves balances as before', async () => {
    const { db, chk } = await seeded();
    const before = await accountBalance((await db.accounts.get(chk))!, await repo.loadState(db));
    const id = await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 2_500, date: '2026-12-02', categoryId: 'sys-groceries' });
    await repo.deleteEntry(db, id);
    await repo.restoreEntries(db, [id]);
    expect(balancesByAccount(await repo.loadState(db)).get(chk)).toBe((before ?? 0) - 2_500);
  });
});

describe('safety copy before a database upgrade', () => {
  async function legacyDb(version: 6) {
    // Make a database as the previous release left it (version 6, no holdings table).
    const { db } = await seeded();
    const chk = (await db.accounts.toArray())[0]!;
    await repo.addEntry(db, { type: 'income', accountId: chk.id, amountMinor: 7_000, date: '2026-12-02', categoryId: 'sys-tips' });
    const data = await readData(db);
    const name = `legacy-${Date.now()}-${++n}`;
    names.push(name);
    const legacy = new Dexie(name);
    legacy.version(version).stores({ ...SCHEMA_V1, ...SCHEMA_V2, ...SCHEMA_V3, ...SCHEMA_V4, ...SCHEMA_V5, ...SCHEMA_V6 } as Record<string, string | null>);
    await legacy.open();
    for (const [table, rows] of Object.entries(data)) {
      if (table === 'holdings' || table === 'settings') continue;
      await legacy.table(table).bulkAdd(rows as unknown[]);
    }
    await legacy.table('settings').put({ key: 'app', ...(data.settings ?? {}) });
    await legacy.table('meta').put({ key: 'google:connection', value: { secret: 'must-never-be-copied' } });
    legacy.close();
    return { name, data };
  }

  it('does nothing for a new install or an up-to-date database', async () => {
    expect(await snapshotBeforeUpgrade('0.0.0', 'does-not-exist')).toBe('none');
    const db = await freshDb();
    expect(db.verno).toBe(DB_VERSION);
    expect(await snapshotBeforeUpgrade('0.0.0', db.name)).toBe('none');
    expect(await readUpgradeSnapshot()).toBeNull();
  });

  it('keeps a restorable backup of the old data, without secrets, and the upgrade still preserves everything', async () => {
    const { name, data } = await legacyDb(6);
    expect(await snapshotBeforeUpgrade('0.10.0', name)).toBe('saved');
    const snap = await readUpgradeSnapshot();
    expect(snap).not.toBeNull();
    expect(snap?.fromDbVersion).toBe(6);
    expect(snap?.file.schemaVersion).toBe(4);
    expect(JSON.stringify(snap?.file)).not.toContain('must-never-be-copied');
    expect(snap?.file.data.entries).toHaveLength(data.entries.length);

    const check = await readBackup(JSON.stringify(snap?.file));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const fresh = await freshDb();
    await restoreBackup(fresh, check.backup);
    expect(balancesByAccount(await repo.loadState(fresh))).toEqual(balancesByAccount({ ...data, categories: data.categories } as never));

    // And the normal upgrade of that old database works as before.
    const upgraded = new PocketLedgerDB(name);
    dbs.push(upgraded);
    await upgraded.open();
    expect(upgraded.verno).toBe(DB_VERSION);
    expect(await upgraded.entries.count()).toBe(data.entries.length);
    expect((await createBackup(upgraded, 'x')).data.entries).toHaveLength(data.entries.length);
  });

  it('keeps only the latest copy, and erasing can remove it', async () => {
    const a = await legacyDb(6);
    await snapshotBeforeUpgrade('0.10.0', a.name);
    const b = await legacyDb(6);
    await snapshotBeforeUpgrade('0.10.1', b.name);
    expect((await readUpgradeSnapshot())?.file.appVersion).toBe('0.10.1');
    await clearUpgradeSnapshot();
    expect(await readUpgradeSnapshot()).toBeNull();
  });
});
