import { afterEach, describe, expect, it } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import { checkBooks } from '@/domain/journal';
import { balancesByAccount } from '@/domain/ledger';
import { ValidationError } from '@/domain/validation';

let n = 0;
const dbs: PocketLedgerDB[] = [];
async function freshDb() { const db = new PocketLedgerDB(`recon-${Date.now()}-${++n}`); dbs.push(db); await db.open(); return db; }
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });

async function seeded() {
  const db = await freshDb();
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
  const pend = await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 5_000, date: '2026-12-04', categoryId: 'sys-dining', status: 'pending' });
  return { db, chk, pend };
}
const bal = async (db: PocketLedgerDB, id: string) => balancesByAccount(await repo.loadState(db)).get(id);

describe('mark as cleared', () => {
  it('makes a pending entry count, without changing its lines, and the books still balance', async () => {
    const { db, chk, pend } = await seeded();
    const before = await db.postings.where('entryId').equals(pend).toArray();
    expect(await bal(db, chk)).toBe(100_000);
    expect(await repo.markCleared(db, [pend])).toBe(1);
    expect(await bal(db, chk)).toBe(95_000);
    expect(await db.postings.where('entryId').equals(pend).toArray()).toEqual(before);
    expect((await db.entries.get(pend))!.status).toBe('posted');
    expect(checkBooks(await repo.loadState(db)).ok).toBe(true);
  });

  it('skips entries that are already posted or deleted', async () => {
    const { db, pend } = await seeded();
    await repo.markCleared(db, [pend]);
    expect(await repo.markCleared(db, [pend])).toBe(0);
  });
});

describe('reconcile', () => {
  it('a pending charge the bank already posted is cleared, not absorbed into an adjustment (no double count)', async () => {
    const { db, chk, pend } = await seeded();
    const r = await repo.reconcileAccount(db, chk, 95_000, '2026-12-10', [pend]);
    expect(r).toEqual({ adjustmentId: null, cleared: 1 });
    expect(await bal(db, chk)).toBe(95_000);
    expect(await db.entries.filter((e) => e.kind === 'adjustment').count()).toBe(0);
  });

  it('records only the real difference, as an adjustment', async () => {
    const { db, chk, pend } = await seeded();
    const r = await repo.reconcileAccount(db, chk, 94_000, '2026-12-10', [pend]);
    expect(r.adjustmentId).toBeTruthy();
    expect(await bal(db, chk)).toBe(94_000);
    expect(checkBooks(await repo.loadState(db)).ok).toBe(true);
  });
});

describe('statement interest and fees', () => {
  async function card() {
    const db = await freshDb();
    const id = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -100_000, openingDate: '2026-01-01' });
    const st = await repo.saveStatement(db, { accountId: id, statementDate: '2026-11-30', statementBalanceMinor: 100_000, minimumPaymentMinor: 3_000, dueDate: '2026-12-25', interestChargedMinor: 1_850, feesChargedMinor: 0 });
    return { db, id, st };
  }

  it('posts the statement’s interest once, as spending on the card linked to the statement', async () => {
    const { db, id, st } = await card();
    const e = (await db.entries.get(await repo.postStatementCharge(db, st, 'interest')))!;
    expect(e).toMatchObject({ kind: 'expense', date: '2026-11-30', statementId: st });
    expect(await bal(db, id)).toBe(-101_850);
    expect(checkBooks(await repo.loadState(db)).ok).toBe(true);
    await expect(repo.postStatementCharge(db, st, 'interest')).rejects.toBeInstanceOf(ValidationError); // never twice
    expect(await db.entries.filter((x) => x.kind === 'expense').count()).toBe(1);
  });

  it('refuses when the statement has no fees entered', async () => {
    const { db, st } = await card();
    await expect(repo.postStatementCharge(db, st, 'fees')).rejects.toBeInstanceOf(ValidationError);
  });
});
