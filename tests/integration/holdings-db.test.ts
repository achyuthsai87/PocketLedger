import { afterEach, describe, expect, it } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import * as hd from '@/data/holdings';
import { createBackup, readBackup, restoreBackup, type BackupFile } from '@/data/backup';
import { TABS, dataFromRemote, localRecords } from '@/data/syncModel';
import { ValidationError } from '@/domain/validation';

let n = 0;
const dbs: PocketLedgerDB[] = [];
async function freshDb() {
  const db = new PocketLedgerDB(`hold-${Date.now()}-${++n}`);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });
const TODAY = '2026-12-14';

async function seeded() {
  const db = await freshDb();
  const inv = await repo.createAccount(db, { name: 'Brokerage', accountType: 'investment', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2026-01-01' });
  const input = { accountId: inv, name: 'Index fund', symbol: ' vti ', unitsMicro: 2_500_000, costMinor: 80_000, valueMinor: 95_000, valueDate: '2026-12-10', notes: ' core ' };
  return { db, inv, chk, input };
}
const journalCount = async (db: PocketLedgerDB) => [await db.entries.count(), await db.postings.count()];

describe('holdings', () => {
  it('saves, edits and deletes without ever touching the journal', async () => {
    const { db, inv, input } = await seeded();
    const before = await journalCount(db);
    const id = await hd.saveHolding(db, input, { today: TODAY });
    expect(await db.holdings.get(id)).toMatchObject({ name: 'Index fund', symbol: 'vti', notes: 'core', unitsMicro: 2_500_000, accountId: inv });
    await hd.saveHolding(db, { ...input, valueMinor: 99_000, valueDate: TODAY }, { id, today: TODAY });
    const edited = await db.holdings.get(id);
    expect(edited?.valueMinor).toBe(99_000);
    expect(edited?.createdAt).toBe((await db.holdings.get(id))?.createdAt);
    await hd.deleteHolding(db, id);
    expect(await db.holdings.count()).toBe(0);
    expect(await journalCount(db)).toEqual(before);
  });

  it('refuses holdings in a non-investment account or with bad numbers, saving nothing', async () => {
    const { db, chk, input } = await seeded();
    await expect(hd.saveHolding(db, { ...input, accountId: chk }, { today: TODAY })).rejects.toBeInstanceOf(ValidationError);
    await expect(hd.saveHolding(db, { ...input, unitsMicro: 0 }, { today: TODAY })).rejects.toBeInstanceOf(ValidationError);
    await expect(hd.saveHolding(db, input, { id: 'nope', today: TODAY })).rejects.toBeInstanceOf(ValidationError);
    expect(await db.holdings.count()).toBe(0);
  });

  it('deleting an account, erasing sample data or clearing everything removes its holdings', async () => {
    const { db, inv, input } = await seeded();
    const empty = await repo.createAccount(db, { name: 'Empty', accountType: 'investment', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
    await hd.saveHolding(db, { ...input, accountId: empty }, { today: TODAY });
    await repo.deleteAccount(db, empty);
    expect(await db.holdings.count()).toBe(0);
    const s = await repo.createAccount(db, { name: 'Sample inv', accountType: 'investment', currencyCode: 'USD', openingBalanceMinor: 1, openingDate: '2026-01-01' }, { isSample: true });
    await hd.saveHolding(db, { ...input, accountId: s }, { today: TODAY });
    await hd.saveHolding(db, { ...input, accountId: inv }, { today: TODAY });
    await repo.removeSampleData(db);
    expect((await db.holdings.toArray()).map((x) => x.accountId)).toEqual([inv]);
    await repo.clearAllData(db);
    expect(await db.holdings.count()).toBe(0);
  });

  it('round-trips through a backup, and a v4 backup restores with no holdings', async () => {
    const { db, input } = await seeded();
    await hd.saveHolding(db, input, { today: TODAY });
    const file = await createBackup(db, '0.11.0');
    expect(file.schemaVersion).toBe(5);
    expect(file.integrity.counts).toMatchObject({ holdings: 1 });
    const check = await readBackup(JSON.stringify(file));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const fresh = await freshDb();
    await restoreBackup(fresh, check.backup);
    expect(await fresh.holdings.toArray()).toEqual(await db.holdings.toArray());

    const { holdings: _h, ...v4data } = file.data;
    const { canonicalJSON, sha256Hex } = await import('@/data/backup');
    const v4: BackupFile = { ...file, schemaVersion: 4, data: v4data as BackupFile['data'], integrity: { ...file.integrity, sha256: await sha256Hex(canonicalJSON(v4data)) } };
    const old = await readBackup(JSON.stringify(v4));
    expect(old.ok).toBe(true);
    if (old.ok) expect(old.backup.data.holdings).toEqual([]);
  });

  it('refuses a backup whose holding points at a missing account', async () => {
    const { db, input } = await seeded();
    await hd.saveHolding(db, input, { today: TODAY });
    const file = await createBackup(db, '0.11.0');
    const data = { ...file.data, holdings: file.data.holdings.map((x) => ({ ...x, accountId: 'ghost' })) };
    const { canonicalJSON, sha256Hex } = await import('@/data/backup');
    const bad: BackupFile = { ...file, data, integrity: { ...file.integrity, sha256: await sha256Hex(canonicalJSON(data)) } };
    const check = await readBackup(JSON.stringify(bad));
    expect(check.ok).toBe(false);
  });

  it('travels in the Google Sheet tab and comes back identical', async () => {
    const { db, input } = await seeded();
    await hd.saveHolding(db, input, { today: TODAY });
    const data = (await createBackup(db, '0.11.0')).data;
    const records = [...localRecords(data).values()].filter((r) => r.tab === TABS.holdings);
    expect(records).toHaveLength(1);
    const back = dataFromRemote(records.map((r) => ({ tab: r.tab, id: r.id, del: false, json: r.json, rev: 'r1', base: null, device: 'd', updated: '', seq: 1 })), data.settings);
    expect(back.damaged).toEqual([]);
    expect(back.data.holdings).toEqual(data.holdings);
  });
});
