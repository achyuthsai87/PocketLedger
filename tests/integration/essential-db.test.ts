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
