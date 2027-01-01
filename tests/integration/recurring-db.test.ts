import { activeOccurrenceLinks, dueOccurrences } from '@/domain/recurring';
import { afterEach, describe, expect, it } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import * as rec from '@/data/recurring';
import { createBackup, readBackup, restoreBackup, type BackupFile } from '@/data/backup';
import { SYNC_TABS, TABS, dataFromRemote, localRecords } from '@/data/syncModel';
import { checkBooks } from '@/domain/journal';
import { balancesByAccount } from '@/domain/ledger';
import { ValidationError } from '@/domain/validation';

let n = 0;
const dbs: PocketLedgerDB[] = [];
async function freshDb() {
  const db = new PocketLedgerDB(`rec-${Date.now()}-${++n}`);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });

async function seeded() {
  const db = await freshDb();
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2026-01-01' });
  const sav = await repo.createAccount(db, { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
  const card = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -50_000, openingDate: '2026-01-01' });
  return { db, chk, sav, card };
}
const TODAY = '2026-12-15';
const rent = (chk: string) => ({ name: 'Rent', kind: 'expense' as const, accountId: chk, amountMinor: 120_000, categoryId: 'sys-housing', frequency: 'monthly' as const, startDate: '2026-11-01' });
const state = async (db: PocketLedgerDB) => repo.loadState(db);

describe('recurring rules', () => {
  it('saving a rule writes nothing to the journal', async () => {
    const { db, chk } = await seeded();
    const before = (await db.entries.count()) + (await db.postings.count());
    await rec.saveRule(db, rent(chk), { today: TODAY });
    expect((await db.entries.count()) + (await db.postings.count())).toBe(before);
  });

  it('confirming records one balanced entry and marks the date; the same date can’t be confirmed twice', async () => {
    const { db, chk } = await seeded();
    const id = await rec.saveRule(db, rent(chk), { today: TODAY });
    const entryId = await rec.confirmOccurrence(db, id, '2026-11-01');
    const e = (await db.entries.get(entryId))!;
    expect(e).toMatchObject({ kind: 'expense', date: '2026-11-01', status: 'posted' });
    expect(checkBooks(await state(db)).ok).toBe(true);
    expect(balancesByAccount(await state(db)).get(chk)).toBe(500_000 - 120_000);
    expect((await db.recurring.get(id))!.handled).toEqual([{ date: '2026-11-01', outcome: 'posted', entryId }]);
    await expect(rec.confirmOccurrence(db, id, '2026-11-01')).rejects.toBeInstanceOf(ValidationError);
    expect(await db.entries.filter((x) => x.kind === 'expense').count()).toBe(1);
  });

  it('can confirm a different amount without changing the rule', async () => {
    const { db, chk } = await seeded();
    const id = await rec.saveRule(db, rent(chk), { today: TODAY });
    await rec.confirmOccurrence(db, id, '2026-11-01', { amountMinor: 125_500 });
    expect(balancesByAccount(await state(db)).get(chk)).toBe(500_000 - 125_500);
    expect((await db.recurring.get(id))!.amountMinor).toBe(120_000);
  });

  it('a transfer rule can pay a card, and the books stay balanced', async () => {
    const { db, chk, card } = await seeded();
    const id = await rec.saveRule(db, { name: 'Visa payment', kind: 'transfer', accountId: chk, toAccountId: card, amountMinor: 20_000, frequency: 'monthly', startDate: '2026-12-10' }, { today: TODAY });
    await rec.confirmOccurrence(db, id, '2026-12-10');
    const s = await state(db);
    expect(checkBooks(s).ok).toBe(true);
    expect(balancesByAccount(s).get(card)).toBe(-30_000);
  });

  it('nothing is half-recorded when the entry is refused (account archived)', async () => {
    const { db, chk } = await seeded();
    const id = await rec.saveRule(db, rent(chk), { today: TODAY });
    await repo.setAccountArchived(db, chk, true);
    await expect(rec.confirmOccurrence(db, id, '2026-11-01')).rejects.toBeInstanceOf(ValidationError);
    expect((await db.recurring.get(id))!.handled).toEqual([]);
    expect(await db.entries.filter((x) => x.kind === 'expense').count()).toBe(0);
  });

  it('skip records nothing and can be undone; only real due dates are accepted', async () => {
    const { db, chk } = await seeded();
    const id = await rec.saveRule(db, rent(chk), { today: TODAY });
    const entries = await db.entries.count();
    await rec.skipOccurrence(db, id, '2026-11-01');
    expect(await db.entries.count()).toBe(entries);
    expect((await db.recurring.get(id))!.handled).toEqual([{ date: '2026-11-01', outcome: 'skipped' }]);
    await rec.unskipOccurrence(db, id, '2026-11-01');
    expect((await db.recurring.get(id))!.handled).toEqual([]);
    await expect(rec.skipOccurrence(db, id, '2026-11-02')).rejects.toBeInstanceOf(ValidationError);
  });

  it('editing keeps history, and the start date of a used rule is fixed; deleting leaves the entries', async () => {
    const { db, chk } = await seeded();
    const id = await rec.saveRule(db, rent(chk), { today: TODAY });
    const entryId = await rec.confirmOccurrence(db, id, '2026-11-01');
    await rec.saveRule(db, { ...rent(chk), name: 'Flat rent', amountMinor: 130_000, startDate: '2026-12-01' }, { id, today: TODAY });
    const r = (await db.recurring.get(id))!;
    expect(r).toMatchObject({ name: 'Flat rent', amountMinor: 130_000, startDate: '2026-11-01' });
    expect(r.handled).toHaveLength(1);
    await rec.deleteRule(db, id);
    expect(await db.recurring.count()).toBe(0);
    expect(await db.entries.get(entryId)).toBeTruthy();
  });

  it('erasing the sample data removes rules that use sample accounts only', async () => {
    const db = await freshDb();
    const s = await repo.createAccount(db, { name: 'Sample', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 1000, openingDate: '2026-01-01' }, { isSample: true });
    const r = await repo.createAccount(db, { name: 'Real', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 1000, openingDate: '2026-01-01' });
    await rec.saveRule(db, { ...rent(s), name: 'Sample rent' }, { today: TODAY });
    await rec.saveRule(db, { ...rent(r), name: 'Real rent' }, { today: TODAY });
    await repo.removeSampleData(db);
    expect((await db.recurring.toArray()).map((x) => x.name)).toEqual(['Real rent']);
  });
});

describe('backups and sync carry recurring rules', () => {
  it('round-trips through a backup', async () => {
    const { db, chk } = await seeded();
    const id = await rec.saveRule(db, rent(chk), { today: TODAY });
    await rec.confirmOccurrence(db, id, '2026-11-01');
    const file = await createBackup(db, '0.7.0');
    expect(file.schemaVersion).toBe(5);
    expect(file.integrity.counts).toMatchObject({ recurring: 1 });
    const check = await readBackup(JSON.stringify(file));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const fresh = await freshDb();
    await restoreBackup(fresh, check.backup);
    expect(await fresh.recurring.toArray()).toEqual(await db.recurring.toArray());
  });

  it('a v3 backup (before recurring rules) still restores, with none', async () => {
    const { db } = await seeded();
    const file = await createBackup(db, '0.6.1');
    const { recurring: _r, ...v3data } = file.data;
    const { canonicalJSON, sha256Hex } = await import('@/data/backup');
    const v3: BackupFile = { ...file, schemaVersion: 3, data: v3data as BackupFile['data'], integrity: { ...file.integrity, sha256: await sha256Hex(canonicalJSON(v3data)) } };
    const check = await readBackup(JSON.stringify(v3));
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.backup.data.recurring).toEqual([]);
  });

  it('refuses a backup whose rule points at a missing account, and changes nothing', async () => {
    const { db, chk } = await seeded();
    await rec.saveRule(db, rent(chk), { today: TODAY });
    const file = await createBackup(db, '0.7.0');
    const bad = { ...file.data, recurring: file.data.recurring.map((r) => ({ ...r, accountId: 'gone' })) };
    const { canonicalJSON, sha256Hex } = await import('@/data/backup');
    const tampered: BackupFile = { ...file, data: bad, integrity: { ...file.integrity, sha256: await sha256Hex(canonicalJSON(bad)) } };
    const check = await readBackup(JSON.stringify(tampered));
    expect(check.ok).toBe(false);
  });

  it('rules get their own sheet tab and come back from it', async () => {
    const { db, chk } = await seeded();
    await rec.saveRule(db, rent(chk), { today: TODAY });
    expect(SYNC_TABS).toContain('Recurring Rules');
    const data = (await createBackup(db, '0.7.0')).data;
    const records = [...localRecords(data).values()].filter((r) => r.tab === TABS.recurring);
    expect(records).toHaveLength(1);
    expect(records[0]!.cells[0]).toBe('Rent');
    const back = dataFromRemote(records.map((r) => ({ tab: r.tab, id: r.id, del: false, json: r.json, rev: 'r1', base: null, device: 'd', updated: '', seq: 1 })), data.settings);
    expect(back.damaged).toEqual([]);
    expect(back.data.recurring).toEqual(data.recurring);
  });
});

describe('answering the bill questions', () => {
  const spend = (db: PocketLedgerDB, accountId: string, date: string, amountMinor: number, o: { status?: 'pending'; categoryId?: string } = {}) =>
    repo.addEntry(db, { type: 'expense', accountId, amountMinor, date, categoryId: o.categoryId ?? 'sys-housing', merchant: 'Landlord', status: o.status });

  it('yes links the recorded payment to the due date without writing anything new', async () => {
    const { db, chk } = await seeded();
    const id = await rec.saveRule(db, rent(chk), { today: TODAY });
    const paid = await spend(db, chk, '2026-11-02', 120_000);
    const before = await db.entries.count();
    await rec.linkOccurrence(db, id, '2026-11-01', paid);
    expect(await db.entries.count()).toBe(before);
    expect((await db.recurring.get(id))!.handled).toEqual([{ date: '2026-11-01', outcome: 'posted', entryId: paid }]);
    // The same payment can't pay two dates, and a handled date can't be linked again.
    await expect(rec.linkOccurrence(db, id, '2026-12-01', paid)).rejects.toBeInstanceOf(ValidationError);
    await expect(rec.linkOccurrence(db, id, '2026-11-01', await spend(db, chk, '2026-11-03', 1_000))).rejects.toBeInstanceOf(ValidationError);
  });

  it('no remembers the payment as different, and editing the bill keeps that', async () => {
    const { db, chk } = await seeded();
    const id = await rec.saveRule(db, rent(chk), { today: TODAY });
    const paid = await spend(db, chk, '2026-12-14', 120_000, { status: 'pending' });
    await rec.rejectMatch(db, id, paid);
    await rec.rejectMatch(db, id, paid);
    expect((await db.recurring.get(id))!.notMatched).toEqual([paid]);
    await rec.saveRule(db, { ...rent(chk), amountMinor: 125_000 }, { id, today: TODAY });
    expect((await db.recurring.get(id))!.notMatched).toEqual([paid]);
  });

  async function suggestedBill(db: PocketLedgerDB, accountId: string) {
    const charges = [];
    for (const date of ['2026-10-17', '2026-11-17', '2026-12-14']) {
      charges.push({ id: await spend(db, accountId, date, 9500, { categoryId: 'sys-utilities' }), date });
    }
    return { name: 'City Power', accountId, categoryId: 'sys-utilities', amountMinor: 9500, charges };
  }

  it('links a payment made before this month’s projected due date', async () => {
    const { db, chk } = await seeded();
    const bill = await suggestedBill(db, chk);
    const id = await rec.addBillFromCharges(db, bill, TODAY);
    await expect(rec.confirmOccurrence(db, id, '2026-12-17')).rejects.toThrow(/already/);
    expect((await db.recurring.get(id))!.handled).toHaveLength(3);
  });

  it('lets only one tab accept the same suggestion or confirm the next payment', async () => {
    const { db, chk } = await seeded();
    const bill = await suggestedBill(db, chk);
    const second = new PocketLedgerDB(db.name);
    await second.open();
    try {
      const tabs = [db, second];
      const added = await Promise.allSettled(tabs.map(tab => rec.addBillFromCharges(tab, bill, TODAY)));
      expect(added.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      expect(await db.recurring.count()).toBe(1);
      const rule = (await db.recurring.toArray())[0]!;
      const before = await db.entries.count();
      const paid = await Promise.allSettled(tabs.map(tab => rec.confirmOccurrence(tab, rule.id, '2027-01-17')));
      expect(paid.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      expect(await db.entries.count()).toBe(before + 1);
    } finally {
      second.close();
    }
  });

  it('rejects stale suggestions without creating a partially linked rule', async () => {
    const { db, chk } = await seeded();
    const bill = await suggestedBill(db, chk);
    await repo.deleteEntry(db, bill.charges[1]!.id);
    await expect(rec.addBillFromCharges(db, bill, TODAY)).rejects.toThrow(ValidationError);
    expect(await db.recurring.count()).toBe(0);
  });

  it('add to Bills makes a monthly bill and links each charge to its month', async () => {
    const { db, chk } = await seeded();
    const charges = [];
    for (const [date, amount] of [['2026-09-05', 8_000], ['2026-10-06', 11_000], ['2026-11-04', 9_500]] as const) {
      charges.push({ id: await spend(db, chk, date, amount, { categoryId: 'sys-utilities' }), date });
    }
    const before = await db.entries.count();
    const id = await rec.addBillFromCharges(db, { name: 'City Power', accountId: chk, categoryId: 'sys-utilities', amountMinor: 9_500, charges }, TODAY);
    expect(await db.entries.count()).toBe(before);
    const r = (await db.recurring.get(id))!;
    expect(r).toMatchObject({ name: 'City Power', kind: 'expense', frequency: 'monthly', startDate: '2026-09-05', amountMinor: 9_500 });
    expect(r.handled).toEqual([
      { date: '2026-09-05', outcome: 'posted', entryId: charges[0]!.id },
      { date: '2026-10-05', outcome: 'posted', entryId: charges[1]!.id },
      { date: '2026-11-05', outcome: 'posted', entryId: charges[2]!.id },
    ]);
  });
});

describe('restoring settings from a file', () => {
  it('keeps well-formed settings and drops damaged ones', async () => {
    const { cleanSettings } = await import('@/data/backup');
    const good = cleanSettings({ baseCurrency: 'EUR', timeZone: 'Asia/Kolkata', theme: 'dark', notBills: ['a'], notDuplicates: ['x|y'], cushions: { USD: 500 }, payday: { frequency: 'monthly', days: [15], weekend: 'same' } });
    expect(good).toMatchObject({ baseCurrency: 'EUR', timeZone: 'Asia/Kolkata', theme: 'dark', notBills: ['a'], notDuplicates: ['x|y'], cushions: { USD: 500 } });
    expect(good.payday).toBeTruthy();
    const bad = cleanSettings({ baseCurrency: 'XXX', timeZone: 'Mars/Base', theme: 'neon', notBills: 'oops', notDuplicates: { a: 1 }, cushions: 'x', tracking: { mode: 'separate' }, monthStartDay: 40 });
    expect(bad).not.toHaveProperty('baseCurrency');
    expect(bad).not.toHaveProperty('timeZone');
    expect(bad).not.toHaveProperty('theme');
    expect(bad).not.toHaveProperty('tracking');
    expect(bad).not.toHaveProperty('monthStartDay');
    expect(bad).not.toHaveProperty('payday');
    expect(bad).toMatchObject({ notBills: [], notDuplicates: [], cushions: {} });
    expect(cleanSettings('nonsense')).toEqual({});
  });
});

describe('recurring payments removed from the ledger', () => {
  it('allows only one replacement after deleting a confirmed payment', async () => {
    const { db, chk } = await seeded();
    const id = await rec.saveRule(db, rent(chk), { today: TODAY });
    const date = '2026-11-01';
    const old = await rec.confirmOccurrence(db, id, date);
    await repo.deleteEntry(db, old);
    const results = await Promise.allSettled([rec.confirmOccurrence(db, id, date), rec.confirmOccurrence(db, id, date)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect((await db.recurring.get(id))!.handled).toHaveLength(1);
    expect(balancesByAccount(await state(db)).get(chk)).toBe(380_000);
  });
});

it('reopens a removed bill, honors undo and keeps an explicit skip', async () => {
  const { db, chk } = await seeded();
  const id = await rec.saveRule(db, rent(chk), { today: TODAY });
  const date = '2026-11-01';
  const entryId = await rec.confirmOccurrence(db, id, date);
  const due = async () => dueOccurrences(activeOccurrenceLinks(await db.recurring.toArray(), await db.entries.toArray()), date);
  const ids = await repo.deleteEntry(db, entryId);
  expect(await due()).toHaveLength(1);
  await repo.restoreEntries(db, ids);
  expect(await due()).toHaveLength(0);
  await expect(rec.skipOccurrence(db, id, date)).rejects.toBeInstanceOf(ValidationError);
  await db.entries.update(entryId, { status: 'void' });
  expect(await due()).toHaveLength(1);
  await rec.skipOccurrence(db, id, date);
  expect(await due()).toHaveLength(0);
  expect((await db.recurring.get(id))!.handled).toEqual([{ date, outcome: 'skipped' }]);
});

it.each(['confirm', 'link'])('prevents a second charge on restore after a replacement via %s', async mode => {
  const { db, chk } = await seeded();
  const id = await rec.saveRule(db, rent(chk), { today: TODAY });
  const date = '2026-11-01';
  const old = await rec.confirmOccurrence(db, id, date);
  await repo.deleteEntry(db, old);
  const replacement = mode === 'confirm' ? await rec.confirmOccurrence(db, id, date)
    : await repo.addEntry(db, { type: 'expense', date, accountId: chk, categoryId: 'sys-housing', amountMinor: 120_000 });
  if (mode === 'link') await rec.linkOccurrence(db, id, date, replacement);
  await expect(repo.restoreEntries(db, [old])).rejects.toThrow(/already has a payment/);
  expect(balancesByAccount(await state(db)).get(chk)).toBe(380_000);
  await repo.deleteEntry(db, replacement);
  await expect(repo.restoreEntries(db, [old, replacement])).rejects.toThrow(/one payment/);
  expect(balancesByAccount(await state(db)).get(chk)).toBe(500_000);
  await repo.restoreEntries(db, [old]);
  expect((await db.recurring.get(id))!.handled[0]?.entryId).toBe(old);
  await expect(repo.restoreEntries(db, [replacement])).rejects.toThrow(/already has a payment/);
});
