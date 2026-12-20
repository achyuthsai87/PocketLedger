import { afterEach, describe, expect, it } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import * as plans from '@/data/plans';
import * as rec from '@/data/recurring';
import { createBackup, encryptBackup, KDF_MAX_ITERATIONS, KDF_MIN_ITERATIONS, PBKDF2_ITERATIONS, readBackup, toB64, type BackupFile, type EncryptedBackupFile } from '@/data/backup';
import { sha256Hex, canonicalJSON } from '@/data/backup';
import { balancesByAccount } from '@/domain/ledger';
import { ValidationError } from '@/domain/validation';

let n = 0;
const dbs: PocketLedgerDB[] = [];
async function freshDb() {
  const db = new PocketLedgerDB(`hard-${Date.now()}-${++n}`);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });
const TODAY = '2026-12-14';

async function seeded() {
  const db = await freshDb();
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
  const sav = await repo.createAccount(db, { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
  return { db, chk, sav };
}
const expense = (accountId: string, name = 'Gym') => ({ name, kind: 'expense' as const, accountId, amountMinor: 4_500, categoryId: 'sys-health', frequency: 'monthly' as const, startDate: '2026-12-20' });
const transfer = (from: string, to: string, name = 'Save') => ({ name, kind: 'transfer' as const, accountId: from, toAccountId: to, amountMinor: 10_000, frequency: 'monthly' as const, startDate: '2026-12-20' });

describe('deleting an account that recurring rules use', () => {
  it('is refused for an expense rule, with the rule named, and nothing is deleted', async () => {
    const { db, chk } = await seeded();
    const empty = await repo.createAccount(db, { name: 'Spare', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
    await rec.saveRule(db, expense(empty), { today: TODAY });
    await expect(repo.deleteAccount(db, empty)).rejects.toThrow(/“Gym”.*Edit or delete it under Bills & recurring first/);
    expect(await db.accounts.get(empty)).toBeTruthy();
    expect(await db.recurring.count()).toBe(1);   // the rule was not silently removed
    expect(await db.entries.where('kind').equals('opening').count()).toBe(1); // the other account’s opening entry is untouched
    void chk;
  });

  it('is refused when the account is a transfer rule’s source or destination', async () => {
    const { db, chk, sav } = await seeded();
    const a = await repo.createAccount(db, { name: 'A', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
    const b = await repo.createAccount(db, { name: 'B', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
    await rec.saveRule(db, transfer(a, chk, 'From A'), { today: TODAY });
    await rec.saveRule(db, transfer(chk, b, 'Into B'), { today: TODAY });
    await expect(repo.deleteAccount(db, a)).rejects.toBeInstanceOf(ValidationError);
    await expect(repo.deleteAccount(db, b)).rejects.toThrow(/“Into B”/);
    expect(await db.accounts.get(a)).toBeTruthy();
    expect(await db.accounts.get(b)).toBeTruthy();
    expect(await db.recurring.count()).toBe(2);
    void sav;
  });

  it('works again once the rule is deleted by the person', async () => {
    const { db } = await seeded();
    const spare = await repo.createAccount(db, { name: 'Spare', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
    const rule = await rec.saveRule(db, expense(spare), { today: TODAY });
    await expect(repo.deleteAccount(db, spare)).rejects.toBeInstanceOf(ValidationError);
    await rec.deleteRule(db, rule);
    await repo.deleteAccount(db, spare);
    expect(await db.accounts.get(spare)).toBeUndefined();
  });
});

describe('removing sample data keeps goal contributions, without dangling links', () => {
  it('clears the link to a removed transfer but keeps the amount, date and goal', async () => {
    const db = await freshDb();
    const s1 = await repo.createAccount(db, { name: 'Sample Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' }, { isSample: true });
    const s2 = await repo.createAccount(db, { name: 'Sample Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' }, { isSample: true });
    const goal = await plans.saveGoal(db, { name: 'Trip', targetMinor: 50_000, currencyCode: 'USD', accountId: s2 } as never);
    const cid = await plans.addContribution(db, { goalId: goal, amountMinor: 12_000, date: '2026-12-02', moveWithAccountId: s1 } as never);
    const before = await db.goalContributions.get(cid);
    expect(before?.entryId).toBeTruthy();
    await repo.removeSampleData(db);
    const after = await db.goalContributions.get(cid);
    expect(after).toMatchObject({ id: cid, goalId: goal, amountMinor: 12_000, date: '2026-12-02', entryId: null });
    expect(await db.entries.get(before!.entryId!)).toBeUndefined();
    expect(await db.accounts.count()).toBe(0);
  });

  it('leaves a contribution that points at a real transfer alone', async () => {
    const db = await freshDb();
    const s1 = await repo.createAccount(db, { name: 'Sample', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 1_000, openingDate: '2026-01-01' }, { isSample: true });
    const r1 = await repo.createAccount(db, { name: 'Real Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
    const r2 = await repo.createAccount(db, { name: 'Real Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
    const goal = await plans.saveGoal(db, { name: 'Fund', targetMinor: 50_000, currencyCode: 'USD', accountId: r2 } as never);
    const cid = await plans.addContribution(db, { goalId: goal, amountMinor: 5_000, date: '2026-12-02', moveWithAccountId: r1 } as never);
    const link = (await db.goalContributions.get(cid))?.entryId;
    await repo.removeSampleData(db);
    expect((await db.goalContributions.get(cid))?.entryId).toBe(link);
    expect(await db.entries.get(link!)).toBeTruthy();
    void s1;
  });
});

describe('reconciling is limited to the chosen account', () => {
  async function twoAccounts() {
    const { db, chk, sav } = await seeded();
    const mine = await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 5_000, date: '2026-12-10', categoryId: 'sys-dining', status: 'pending' });
    const theirs = await repo.addEntry(db, { type: 'expense', accountId: sav, amountMinor: 2_000, date: '2026-12-10', categoryId: 'sys-dining', status: 'pending' });
    return { db, chk, sav, mine, theirs };
  }

  it('rejects the whole reconciliation when a selected entry belongs to another account', async () => {
    const { db, chk, mine, theirs } = await twoAccounts();
    const before = { entries: JSON.stringify(await db.entries.toArray()), n: await db.entries.count() };
    await expect(repo.reconcileAccount(db, chk, 90_000, TODAY, [mine, theirs])).rejects.toThrow(/different account/);
    expect(JSON.stringify(await db.entries.toArray())).toBe(before.entries); // nothing cleared, nothing adjusted
    expect(await db.entries.count()).toBe(before.n);
  });

  it('rejects ids that are missing, deleted or already posted', async () => {
    const { db, chk, mine } = await twoAccounts();
    const posted = await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 100, date: '2026-12-10', categoryId: 'sys-dining' });
    const gone = await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 100, date: '2026-12-10', categoryId: 'sys-dining', status: 'pending' });
    await repo.deleteEntry(db, gone);
    for (const bad of ['nope', posted, gone]) {
      await expect(repo.reconcileAccount(db, chk, 95_000, TODAY, [mine, bad])).rejects.toThrow(/no longer pending/);
    }
    expect((await db.entries.get(mine))?.status).toBe('pending');
  });

  it('clears only this account’s pending entries and adjusts the rest, in one step', async () => {
    const { db, chk, mine, theirs } = await twoAccounts();
    const r = await repo.reconcileAccount(db, chk, 94_000, TODAY, [mine, mine]); // a repeated id is harmless
    expect(r.cleared).toBe(1);
    expect((await db.entries.get(mine))?.status).toBe('posted');
    expect((await db.entries.get(theirs))?.status).toBe('pending');
    expect(r.adjustmentId).toBeTruthy(); // 100,000 - 5,000 = 95,000 vs the bank's 94,000
    expect(balancesByAccount(await repo.loadState(db)).get(chk)).toBe(94_000);
  });
});

describe('encrypted backup input is validated before any key work', () => {
  async function encrypted(iterations = KDF_MIN_ITERATIONS): Promise<EncryptedBackupFile> {
    const { db } = await seeded();
    return encryptBackup(await createBackup(db, '0.11.1'), 'correct horse', iterations);
  }
  const open = (f: unknown) => readBackup(JSON.stringify(f), 'correct horse');
  const reasonOf = (r: Awaited<ReturnType<typeof open>>) => (r.ok ? 'ok' : r.errors.join(' '));

  it('opens files with the settings every released version used (600,000 rounds), and with the minimum', async () => {
    const f = await encrypted(PBKDF2_ITERATIONS);
    expect(f.kdf).toMatchObject({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000 });
    expect((await open(f)).ok).toBe(true);
    expect((await open(await encrypted(KDF_MIN_ITERATIONS))).ok).toBe(true);
  });

  it('opens an encrypted backup of older data (schema v3) and migrates it', async () => {
    const { db } = await seeded();
    const file = await createBackup(db, '0.6.1');
    const { recurring: _r, holdings: _h, ...v3data } = file.data;
    const v3: BackupFile = { ...file, schemaVersion: 3, data: v3data as BackupFile['data'], integrity: { ...file.integrity, sha256: await sha256Hex(canonicalJSON(v3data)) } };
    const r = await open(await encryptBackup(v3, 'correct horse', KDF_MIN_ITERATIONS));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.backup.data.recurring).toEqual([]);
  });

  it('refuses iteration counts outside the safe range, without trying to derive a key', async () => {
    const f = await encrypted();
    const started = Date.now();
    for (const iterations of [0, 1, KDF_MIN_ITERATIONS - 1, KDF_MAX_ITERATIONS + 1, 2_000_000_000, 1e12, -5, 1.5, NaN, '600000', null]) {
      const r = await open({ ...f, kdf: { ...f.kdf, iterations } });
      expect(r.ok).toBe(false);
      expect(reasonOf(r)).toMatch(/safe range/);
    }
    expect(Date.now() - started).toBeLessThan(2_000); // all refused up front: no PBKDF2 ran
    expect((await open({ ...f, kdf: { ...f.kdf, iterations: KDF_MAX_ITERATIONS } })).ok).toBe(false); // reaches the key step: wrong key, not a range error
  });

  it('refuses another KDF or hash or cipher name', async () => {
    const f = await encrypted();
    expect(reasonOf(await open({ ...f, kdf: { ...f.kdf, name: 'scrypt' } }))).toMatch(/key method/);
    expect(reasonOf(await open({ ...f, kdf: { ...f.kdf, hash: 'SHA-1' } }))).toMatch(/key method/);
    expect(reasonOf(await open({ ...f, cipher: { ...f.cipher, name: 'AES-CBC' } }))).toMatch(/cipher/);
  });

  it('refuses a salt, IV or ciphertext of the wrong size or encoding', async () => {
    const f = await encrypted();
    const b64 = (n: number) => toB64(new Uint8Array(n));
    expect(reasonOf(await open({ ...f, kdf: { ...f.kdf, salt: b64(8) } }))).toMatch(/salt/);
    expect(reasonOf(await open({ ...f, kdf: { ...f.kdf, salt: b64(32) } }))).toMatch(/salt/);
    expect(reasonOf(await open({ ...f, kdf: { ...f.kdf, salt: '!!!not base64!!!' } }))).toMatch(/salt/);
    expect(reasonOf(await open({ ...f, kdf: { ...f.kdf, salt: 42 } }))).toMatch(/salt/);
    expect(reasonOf(await open({ ...f, cipher: { ...f.cipher, iv: b64(11) } }))).toMatch(/IV/);
    expect(reasonOf(await open({ ...f, cipher: { ...f.cipher, iv: b64(16) } }))).toMatch(/IV/);
    expect(reasonOf(await open({ ...f, cipher: { ...f.cipher, iv: '' } }))).toMatch(/IV/);
    expect(reasonOf(await open({ ...f, ciphertext: '' }))).toMatch(/data is damaged/);
    expect(reasonOf(await open({ ...f, ciphertext: b64(15) }))).toMatch(/data is damaged/);
    expect(reasonOf(await open({ ...f, ciphertext: 'a@b' }))).toMatch(/data is damaged/);
    expect(reasonOf(await open({ ...f, kdf: undefined }))).toMatch(/incomplete/);
  });

  it('still tells a wrong password from damage', async () => {
    const f = await encrypted();
    expect(await readBackup(JSON.stringify(f), 'wrong password')).toMatchObject({ ok: false, reason: 'wrong_password' });
    const tampered = { ...f, ciphertext: toB64(new Uint8Array(64)) };
    expect(await open(tampered)).toMatchObject({ ok: false, reason: 'wrong_password' });
  });
});

describe('sample data includes a budget and a goal', () => {
  it('so Budget isn’t empty, and removing the sample takes them out but leaves your own', async () => {
    const db = await freshDb();
    const { loadSampleData } = await import('@/data/sample');
    await loadSampleData(db, TODAY, 'USD');
    expect(await db.budgets.count()).toBe(1);
    expect(await db.goals.count()).toBe(1);
    expect(await db.goalContributions.count()).toBe(1);
    const mine = await plans.saveBudget(db, { categoryId: 'sys-dining', currencyCode: 'USD', period: 'monthly', amountMinor: 10_000 }, { today: TODAY, prefs: { weekStartsOn: 0, monthStartDay: 1 } });
    const myGoal = await plans.saveGoal(db, { name: 'Car', targetMinor: 500_000, currencyCode: 'USD' });
    const budget = await db.budgets.filter(b => b.isSample === true).first();
    const goal = await db.goals.filter(g => g.isSample === true).first();
    expect(budget).toBeDefined();
    expect(goal).toBeDefined();
    await plans.saveBudget(db, { categoryId: 'sys-groceries', currencyCode: 'USD', period: 'monthly', amountMinor: 30000, notes: 'Edited' }, { id: budget!.id, today: TODAY, prefs: { weekStartsOn: 0, monthStartDay: 1 } });
    await plans.saveGoal(db, { name: 'Edited', targetMinor: 200000, currencyCode: 'USD' }, goal!.id);
    await db.budgets.update(mine, { notes: repo.SAMPLE_NOTE });
    await db.goals.update(myGoal, { description: repo.SAMPLE_NOTE });
    await repo.removeSampleData(db);
    expect((await db.budgets.toArray()).map((b) => b.id)).toEqual([mine]);
    expect((await db.goals.toArray()).map((g) => g.id)).toEqual([myGoal]);
    expect(await db.goalContributions.count()).toBe(0);
    expect(await db.accounts.count()).toBe(0);
  });
});
