import { afterEach, describe, expect, it } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import { createBackup, readBackup, restoreBackup } from '@/data/backup';

let n = 0;
const dbs: PocketLedgerDB[] = [];
async function freshDb() {
  const db = new PocketLedgerDB(`ess-${Date.now()}-${++n}`);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });

describe('essential-spending flag on a category', () => {
  it('is saved, survives a backup restore, and an older backup without it still restores', async () => {
    const db = await freshDb();
    await repo.setCategoryEssential(db, 'sys-dining', true);
    await repo.setCategoryEssential(db, 'sys-groceries', false);
    expect((await db.categories.get('sys-dining'))?.isEssential).toBe(true);
    expect((await db.categories.get('sys-groceries'))?.isEssential).toBe(false);
    expect((await db.categories.get('sys-housing'))?.isEssential).toBeUndefined(); // untouched: the built-in default applies

    const file = await createBackup(db, '0.14.0');
    const check = await readBackup(JSON.stringify(file));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const fresh = await freshDb();
    await restoreBackup(fresh, check.backup);
    expect((await fresh.categories.get('sys-dining'))?.isEssential).toBe(true);
    expect((await fresh.categories.get('sys-groceries'))?.isEssential).toBe(false);
  });
});

describe('holding type and SIP plan', () => {
  it('survive a backup and restore', async () => {
    const { saveHolding } = await import('@/data/holdings');
    const db = await freshDb();
    const inv = await repo.createAccount(db, { name: 'Brokerage', accountType: 'investment', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
    const id = await saveHolding(db, { accountId: inv, name: 'Fund', unitsMicro: 1_000_000, costMinor: 1_000, valueMinor: 1_100, valueDate: '2026-12-01', assetClass: 'fund', sip: { amountMinor: 5_000, frequency: 'weekly', startDate: '2026-11-01', endDate: null } }, { today: '2026-12-14' });
    const check = await readBackup(JSON.stringify(await createBackup(db, '0.16.0')));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const fresh = await freshDb();
    await restoreBackup(fresh, check.backup);
    expect(await fresh.holdings.get(id)).toMatchObject({ assetClass: 'fund', sip: { amountMinor: 5_000, frequency: 'weekly', startDate: '2026-11-01' } });
  });
  it('an older holding with neither field still validates in a backup', async () => {
    const { saveHolding } = await import('@/data/holdings');
    const db = await freshDb();
    const inv = await repo.createAccount(db, { name: 'Brokerage', accountType: 'investment', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
    const id = await saveHolding(db, { accountId: inv, name: 'Old', unitsMicro: 1_000_000, costMinor: 1, valueMinor: 1, valueDate: '2026-12-01' }, { today: '2026-12-14' });
    await db.holdings.update(id, { assetClass: undefined, sip: undefined });
    const check = await readBackup(JSON.stringify(await createBackup(db, '0.16.0')));
    expect(check.ok).toBe(true);
  });
});
