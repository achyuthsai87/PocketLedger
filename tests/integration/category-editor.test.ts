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
const style = { iconKey: 'coffee', colorToken: 'tone-blue', isEssential: true };
describe('category lifecycle', () => {
  it('restores appearance and essential flag, protects defaults and rejects duplicates', async () => {
    const db = await freshDb();
    const id = await repo.addCategory(db, 'Beans', 'expense', style);
    await expect(repo.addCategory(db, ' BEANS ', 'expense')).rejects.toThrow(/already/);
    await expect(repo.editCategory(db, id, 'Groceries', style)).rejects.toThrow(/already/);
    await repo.editCategory(db, id, 'Coffee', style);
    const check = await readBackup(JSON.stringify(await createBackup(db, '0.54.16')));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const fresh = await freshDb();
    await restoreBackup(fresh, check.backup);
    expect(await fresh.categories.get(id)).toMatchObject({ ...style, name: 'Coffee' });
    await expect(repo.previewCategoryRemoval(db, 'sys-groceries')).rejects.toThrow(/built-in/i);
    const preview = await repo.previewCategoryRemoval(db, id);
    await repo.removeCategory(db, id, preview.signature);
    expect(await db.categories.get(id)).toBeUndefined();
  });

  it('checks references again on commit and preserves deleted split entry amounts', async () => {
    const db = await freshDb();
    const id = await repo.addCategory(db, 'Coffee', 'expense', style);
    const before = await repo.previewCategoryRemoval(db, id);
    const accountId = await repo.createAccount(db, { name: 'Bank', accountType: 'checking', currencyCode: 'INR', openingDate: '2026-01-01', openingBalanceMinor: 50000 });
    const entry = await repo.addEntry(db, { type: 'expense', date: '2026-01-03', accountId, amountMinor: 500,
      splits: [{categoryId: id, amountMinor: 200}, {categoryId: 'sys-household', amountMinor: 300}] });
    await repo.deleteEntry(db, entry);
    await expect(repo.removeCategory(db, id, before.signature)).rejects.toThrow(/changed/);
    const preview = await repo.previewCategoryRemoval(db, id);
    expect(preview.count).toBe(1);
    for (const target of [undefined, id, 'sys-salary', 'sys-interest']) {
      await expect(repo.removeCategory(db, id, preview.signature, target)).rejects.toThrow();
    }
    const lines = await db.postings.toArray();
    await repo.removeCategory(db, id, preview.signature, 'sys-dining');
    expect(await db.postings.toArray()).toEqual(lines.map(p => p.ledgerId === id ? {...p, ledgerId: 'sys-dining'} : p));
    expect((await db.entries.get(entry))?.deletedAt).toBeTruthy();
    expect(await db.categories.get(id)).toBeUndefined();
  });

  it('blocks deletion when a saved filter references the category', async () => {
    const db = await freshDb();
    const id = await repo.addCategory(db, 'Coffee', 'expense');
    const now = new Date().toISOString();
    await db.savedFilters.add({id:'f',name:'Filter',spec:{categoryId:id},sortOrder:1,createdAt:now,updatedAt:now});
    await expect(repo.previewCategoryRemoval(db, id)).rejects.toThrow(/saved filters/);
  });
});

it('retains category links to budgets and paused recurring rules', async () => {
  const { saveBudget, deleteBudget } = await import('@/data/plans');
  const { saveRule, setRulePaused } = await import('@/data/recurring');
  const { DEFAULT_PERIOD_PREFS } = await import('@/domain/dates');
  const db = await freshDb();
  const categoryId = await repo.addCategory(db, 'Coffee', 'expense');
  const today = '2026-12-01';
  const budget = await saveBudget(db, { categoryId, currencyCode: 'USD', period: 'monthly', amountMinor: 5000 }, {today, prefs: DEFAULT_PERIOD_PREFS});
  await expect(repo.previewCategoryRemoval(db, categoryId)).rejects.toThrow(/budgets/);
  await deleteBudget(db, budget);
  const accountId = await repo.createAccount(db, { name: 'Cash', accountType: 'cash', currencyCode: 'USD', openingDate: today, openingBalanceMinor: 0 });
  const rule = await saveRule(db, { name: 'Beans', kind: 'expense', accountId, amountMinor: 200, categoryId, frequency: 'monthly', startDate: today }, {today});
  await setRulePaused(db, rule, true);
  await expect(repo.previewCategoryRemoval(db, categoryId)).rejects.toThrow(/recurring/);
});
