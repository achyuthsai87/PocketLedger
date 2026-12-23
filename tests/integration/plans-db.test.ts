import { afterEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { PocketLedgerDB, SCHEMA_V1, SCHEMA_V2 } from '@/data/db';
import * as repo from '@/data/repo';
import * as plans from '@/data/plans';
import { canonicalJSON, createBackup, readBackup, restoreBackup, type BackupFile } from '@/data/backup';
import { defaultCategories } from '@/domain/categories';
import { periodContaining, type PeriodPrefs } from '@/domain/dates';
import { budgetAmountFor, budgetHistory } from '@/domain/budgets';
import { goalSaved } from '@/domain/goals';
import { checkBooks, linesByEntry } from '@/domain/journal';
import { balancesByAccount, totalsByCurrency } from '@/domain/ledger';
import { periodSummary } from '@/domain/reports';
import { ValidationError } from '@/domain/validation';
import { readable } from '../helpers';

let n = 0;
const dbs: PocketLedgerDB[] = [];
async function freshDb(name = `plans-${Date.now()}-${++n}`) {
  const db = new PocketLedgerDB(name);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
});

const PREFS: PeriodPrefs = { weekStartsOn: 0, monthStartDay: 1 };
const DEC = periodContaining('month', '2026-12-15', PREFS);

async function seeded() {
  const db = await freshDb();
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 300_000, openingDate: '2026-01-01' });
  const sav = await repo.createAccount(db, { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
  return { db, chk, sav };
}
const sha = async (data: unknown) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJSON(data))))].map((x) => x.toString(16).padStart(2, '0')).join('');

describe('upgrading a v2 database to the current version', () => {
  it('adds the new tables and leaves every existing record exactly as it was', async () => {
    const name = `v2-${Date.now()}-${++n}`;
    const old = new Dexie(name);
    old.version(1).stores(SCHEMA_V1);
    old.version(2).stores(SCHEMA_V2);
    await old.open();
    // Real v2 data, written through the app's own builders.
    const tmp = await freshDb();
    const chk = await repo.createAccount(tmp, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
    await repo.addEntry(tmp, { type: 'expense', accountId: chk, amountMinor: 2_500, date: '2026-12-02', categoryId: 'sys-dining' });
    const before = await repo.loadState(tmp);
    await old.table('accounts').bulkAdd(before.accounts);
    await old.table('entries').bulkAdd(before.entries);
    await old.table('postings').bulkAdd(before.postings);
    await old.table('categories').bulkAdd(defaultCategories('2026-12-01T00:00:00.000Z'));
    await old.table('settings').add({ key: 'app', baseCurrency: 'USD', onboarded: true });
    old.close();

    const db = await freshDb(name);
    expect(db.verno).toBe(7); // v3 plans + v4 sync bookkeeping + v5 sync history + v6 recurring rules + v7 holdings, all additive
    const after = await repo.loadState(db);
    expect(after.accounts).toEqual(before.accounts);
    expect(after.entries).toEqual(before.entries);
    expect(after.postings).toEqual(before.postings);
    expect(await db.budgets.count()).toBe(0);
    expect(await db.goals.count()).toBe(0);
    expect(await db.syncRecords.count()).toBe(0);
    expect(await db.syncHistory.count()).toBe(0);
    expect(balancesByAccount(after).get(chk)).toBe(97_500);
    expect((await repo.getSettings(db)).onboarded).toBe(true);
  });
});

describe('budgets', () => {
  it('a new monthly amount applies from this month on; earlier months keep theirs', async () => {
    const { db } = await seeded();
    const id = await plans.saveBudget(db, { categoryId: 'sys-dining', currencyCode: 'USD', period: 'monthly', amountMinor: 25_000 }, { today: '2026-10-05', prefs: PREFS });
    await plans.saveBudget(db, { categoryId: 'sys-dining', currencyCode: 'USD', period: 'monthly', amountMinor: 30_000 }, { id, today: '2026-12-13', prefs: PREFS });
    const b = (await db.budgets.get(id))!;
    expect(b.amounts).toEqual([{ effectiveFrom: '2026-10-01', amountMinor: 25_000 }, { effectiveFrom: '2026-12-01', amountMinor: 30_000 }]);
    expect(budgetAmountFor(b, periodContaining('month', '2026-11-20', PREFS))).toBe(25_000);
    expect(budgetAmountFor(b, DEC)).toBe(30_000);
    // Category can't be switched on an existing budget; the history would stop meaning anything.
    await plans.saveBudget(db, { categoryId: 'sys-travel', currencyCode: 'USD', period: 'monthly', amountMinor: 30_000 }, { id, today: '2026-12-13', prefs: PREFS });
    expect((await db.budgets.get(id))!.categoryId).toBe('sys-dining');
    await expect(plans.saveBudget(db, { categoryId: 'sys-dining', currencyCode: 'USD', period: 'monthly', amountMinor: 1 }, { today: '2026-12-13', prefs: PREFS })).rejects.toBeInstanceOf(ValidationError);
    await plans.deleteBudget(db, id);
    expect(await db.budgets.count()).toBe(0);
  });
});

describe('savings goals', () => {
  it('setting money aside changes no balance, income, spending or net worth', async () => {
    const { db, sav } = await seeded();
    const before = await repo.loadState(db);
    const goal = await plans.saveGoal(db, { name: 'Emergency fund', targetMinor: 500_000, currencyCode: 'USD', accountId: sav, targetDate: '2027-12-01' });
    await plans.addContribution(db, { goalId: goal, date: '2026-12-05', amountMinor: 80_000 });
    const after = await repo.loadState(db);
    expect(after.entries).toEqual(before.entries);
    expect(after.postings).toEqual(before.postings);
    expect(goalSaved(goal, await db.goalContributions.toArray())).toBe(80_000);
  });

  it('“also move the money” records one balanced transfer, linked to the contribution', async () => {
    const { db, chk, sav } = await seeded();
    const goal = await plans.saveGoal(db, { name: 'New laptop', targetMinor: 150_000, currencyCode: 'USD', accountId: sav });
    const worthBefore = totalsByCurrency(await repo.loadState(db)).get('USD')!.netWorth;
    const cid = await plans.addContribution(db, { goalId: goal, date: '2026-12-05', amountMinor: 40_000, moveWithAccountId: chk });
    const c = (await db.goalContributions.get(cid))!;
    expect(c.entryId).toBeTruthy();
    const state = await repo.loadState(db);
    expect(readable(linesByEntry(state.postings).get(c.entryId!)!)).toEqual([[sav, 40_000], [chk, -40_000]]);
    expect(balancesByAccount(state).get(chk)).toBe(260_000);
    expect(balancesByAccount(state).get(sav)).toBe(140_000);
    expect(totalsByCurrency(state).get('USD')!.netWorth).toBe(worthBefore);
    expect(periodSummary(state, DEC, 'USD')).toMatchObject({ income: 0, spending: 0, movedToSavings: 40_000 });
    expect(checkBooks(state).ok).toBe(true);
    // Taking money out moves it back the other way.
    await plans.addContribution(db, { goalId: goal, date: '2026-12-06', amountMinor: -10_000, moveWithAccountId: chk });
    expect(balancesByAccount(await repo.loadState(db)).get(chk)).toBe(270_000);
    expect(goalSaved(goal, await db.goalContributions.toArray())).toBe(30_000);
  });

  it('a contribution that fails writes nothing at all', async () => {
    const { db, chk } = await seeded();
    const goal = await plans.saveGoal(db, { name: 'Trip', targetMinor: 90_000, currencyCode: 'USD' }); // no account yet
    const before = { entries: await db.entries.count(), postings: await db.postings.count(), contributions: await db.goalContributions.count() };
    await expect(plans.addContribution(db, { goalId: goal, date: '2026-12-05', amountMinor: 5_000, moveWithAccountId: chk })).rejects.toThrow(/where this goal’s money is kept/);
    await expect(plans.addContribution(db, { goalId: goal, date: '2026-12-05', amountMinor: -1 })).rejects.toThrow(/more than is set aside/);
    expect({ entries: await db.entries.count(), postings: await db.postings.count(), contributions: await db.goalContributions.count() }).toEqual(before);
  });

  it('deleting a goal removes its allocations but keeps transfers that really happened', async () => {
    const { db, chk, sav } = await seeded();
    const goal = await plans.saveGoal(db, { name: 'Car', targetMinor: 900_000, currencyCode: 'USD', accountId: sav });
    const cid = await plans.addContribution(db, { goalId: goal, date: '2026-12-05', amountMinor: 20_000, moveWithAccountId: chk });
    const entryId = (await db.goalContributions.get(cid))!.entryId!;
    await plans.deleteGoal(db, goal);
    expect(await db.goalContributions.count()).toBe(0);
    expect(await db.entries.get(entryId)).toBeTruthy();
    // Purging the transfer later only removes the contribution's link, never its amount.
    const g2 = await plans.saveGoal(db, { name: 'Bike', targetMinor: 50_000, currencyCode: 'USD', accountId: sav });
    const c2 = await plans.addContribution(db, { goalId: g2, date: '2026-12-07', amountMinor: 5_000, moveWithAccountId: chk });
    const e2 = (await db.goalContributions.get(c2))!.entryId!;
    await repo.deleteEntry(db, e2);
    await repo.purgeDeleted(db);
    expect(await db.goalContributions.get(c2)).toMatchObject({ amountMinor: 5_000, entryId: null });
  });

  it('removing an unused account unlinks goals kept in it', async () => {
    const { db } = await seeded();
    const spare = await repo.createAccount(db, { name: 'Spare', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
    const goal = await plans.saveGoal(db, { name: 'Gift', targetMinor: 10_000, currencyCode: 'USD', accountId: spare });
    await repo.deleteAccount(db, spare);
    expect((await db.goals.get(goal))!.accountId).toBeNull();
  });
});

describe('saved filters', () => {
  it('save, rename and delete; names stay unique', async () => {
    const { db } = await seeded();
    const id = await plans.saveFilter(db, 'Big purchases', { type: 'spending', minAmount: '100' });
    await expect(plans.saveFilter(db, 'big purchases', { type: 'income' })).rejects.toThrow(/already have a filter/);
    await plans.renameFilter(db, id, 'Over $100');
    expect(await db.savedFilters.get(id)).toMatchObject({ name: 'Over $100', spec: { type: 'spending', minAmount: '100' } });
    await plans.deleteFilter(db, id);
    expect(await db.savedFilters.count()).toBe(0);
  });
});

describe('backups carry budgets, goals and saved filters', () => {
  async function populated() {
    const s = await seeded();
    await plans.saveBudget(s.db, { categoryId: null, currencyCode: 'USD', period: 'monthly', amountMinor: 200_000 }, { today: '2026-12-13', prefs: PREFS });
    const goal = await plans.saveGoal(s.db, { name: 'Emergency fund', targetMinor: 500_000, currencyCode: 'USD', accountId: s.sav });
    await plans.addContribution(s.db, { goalId: goal, date: '2026-12-05', amountMinor: 30_000, moveWithAccountId: s.chk });
    await plans.saveFilter(s.db, 'Dining', { categoryId: 'sys-dining' });
    return s;
  }

  it('round-trips everything', async () => {
    const { db } = await populated();
    const file = await createBackup(db, '0.3.0');
    expect(file.integrity.counts).toMatchObject({ budgets: 1, goals: 1 });
    const check = await readBackup(JSON.stringify(file));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const fresh = await freshDb();
    await restoreBackup(fresh, check.backup);
    for (const t of ['accounts', 'entries', 'postings', 'budgets', 'goals', 'goalContributions', 'savedFilters'] as const) expect(await fresh[t].toArray()).toEqual(await db[t].toArray());
  });

  it('a v2 backup (before budgets existed) still restores', async () => {
    const { db } = await seeded();
    const file = await createBackup(db, '0.2.0');
    const { budgets: _b, goals: _g, goalContributions: _c, savedFilters: _f, ...v2data } = file.data;
    const v2: BackupFile = { ...file, schemaVersion: 2, data: v2data as BackupFile['data'], integrity: { ...file.integrity, sha256: await sha(v2data) } };
    const check = await readBackup(JSON.stringify(v2));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.backup.data).toMatchObject({ budgets: [], goals: [], goalContributions: [], savedFilters: [] });
  });

  it('refuses a backup whose goal money points at a missing goal, leaving data untouched', async () => {
    const { db } = await populated();
    const before = await db.goalContributions.toArray();
    const file = await createBackup(db, '0.3.0');
    file.data.goalContributions[0]!.goalId = 'missing';
    file.integrity.sha256 = await sha(file.data);
    expect(await readBackup(JSON.stringify(file))).toMatchObject({ ok: false, errors: [expect.stringMatching(/its goal is missing/)] });
    expect(await db.goalContributions.toArray()).toEqual(before);
  });
});

it('preserves spending and historical limits on restore and rejects conflicting limits before import', async () => {
  const { db, chk } = await seeded();
  const input = { categoryId: 'sys-dining', currencyCode: 'USD', period: 'monthly' as const, amountMinor: 10_000 };
  const id = await plans.saveBudget(db, input, { today: '2026-11-03', prefs: PREFS });
  await plans.saveBudget(db, { ...input, amountMinor: 15_000 }, { id, today: '2026-12-12', prefs: PREFS });
  await repo.addEntry(db, { type: 'expense', accountId: chk, date: '2026-12-02', categoryId: 'sys-dining', amountMinor: 3050 });
  const file = await createBackup(db, '0.54.41');
  const checked = await readBackup(JSON.stringify(file));
  if (!checked.ok) throw Error(checked.errors.join(', '));
  const target = await freshDb();
  await restoreBackup(target, checked.backup);
  const history = budgetHistory((await target.budgets.get(id))!, await repo.loadState(target), '2026-12-15', PREFS);
  expect(history.map(h => [h.amountMinor, h.spentMinor, h.remainingMinor])).toEqual([[15000, 3050, 11950], [10000, 0, 10000]]);
  file.data.budgets[0]!.amounts.push({ effectiveFrom: '2026-12-01', amountMinor: 1 });
  file.integrity.sha256 = await sha(file.data);
  expect(await readBackup(JSON.stringify(file))).toMatchObject({ ok: false, errors: [expect.stringMatching(/duplicate effective date/)] });
  expect(await target.budgets.toArray()).toEqual(await db.budgets.toArray());
});
