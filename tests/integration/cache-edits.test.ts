/**
 * The lookups behind card payments, balances and lists are built once per ledger and reused. These edits
 * keep the number of transactions and lines the same, so a cache keyed only on size would miss them.
 * Every figure must still follow the edit: once through the database (how the app reads its ledger),
 * and once on the same arrays edited in place.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import { chargesForDebt, paymentsToDebt, statementProgress, upcomingPayments } from '@/domain/debt';
import { entriesById, linesByEntry } from '@/domain/journal';
import { balancesByAccount } from '@/domain/ledger';
import { periodSummary } from '@/domain/reports';
import { customPeriod } from '@/domain/dates';
import { Book } from '../helpers';

const TODAY = '2026-12-20';
const dbs: PocketLedgerDB[] = [];
let n = 0;
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });

async function ledger() {
  const db = new PocketLedgerDB(`cache-${Date.now()}-${++n}`);
  dbs.push(db);
  await db.open();
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 300_000, openingDate: '2026-01-01' });
  const card = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -20_000, openingDate: '2026-01-01' });
  const st = await repo.saveStatement(db, { accountId: card, statementDate: '2026-11-28', dueDate: '2026-12-25', statementBalanceMinor: 20_000, minimumPaymentMinor: 5_000 });
  const pay = await repo.addTransfer(db, { fromAccountId: chk, toAccountId: card, amountMinor: 5_000, date: '2026-12-05' });
  const lunch = await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 1_200, date: '2026-12-06', categoryId: 'sys-dining' });
  return { db, chk, card, st, pay, lunch };
}
const progress = async (db: PocketLedgerDB, stId: string) => {
  const s = await repo.loadState(db);
  return statementProgress(s.statements.find((x) => x.id === stId)!, s, TODAY, 5);
};

describe('edits that keep the number of records the same', () => {
  it('changing a card payment’s amount updates the statement, reminders and balances', async () => {
    const { db, chk, card, st, pay } = await ledger();
    const before = await repo.loadState(db);
    expect((await progress(db, st)).paidMinor).toBe(5_000);
    expect(upcomingPayments(before, TODAY, 5).find((p) => p.accountId === card)?.amountMinor).toBe(15_000);
    await repo.updateTransfer(db, pay, { fromAccountId: chk, toAccountId: card, amountMinor: 20_000, date: '2026-12-05' });
    const after = await repo.loadState(db);
    expect(after.entries.length).toBe(before.entries.length);
    expect(after.postings.length).toBe(before.postings.length);
    expect(await progress(db, st)).toMatchObject({ paidMinor: 20_000, status: 'paid' });
    expect(upcomingPayments(after, TODAY, 5).find((p) => p.accountId === card)).toBeUndefined();
    expect(balancesByAccount(after).get(card)).toBe(0);
    expect(paymentsToDebt(card, after).map((p) => p.amountMinor)).toEqual([20_000]);
  });

  it('deleting a payment (kept as deleted, so the count stays) takes it off the statement', async () => {
    const { db, st, pay } = await ledger();
    const before = await repo.loadState(db);
    await repo.deleteEntry(db, pay);
    const after = await repo.loadState(db);
    expect(after.entries.length).toBe(before.entries.length);
    expect((await progress(db, st)).paidMinor).toBe(0);
  });

  it('changing a purchase’s amount or category updates spending', async () => {
    const { db, chk, lunch } = await ledger();
    const dec = customPeriod('2026-12-01', '2026-12-31');
    expect(periodSummary(await repo.loadState(db), dec, 'USD').spending).toBe(1_200);
    await repo.updateEntry(db, lunch, { type: 'expense', accountId: chk, amountMinor: 3_000, date: '2026-12-06', categoryId: 'sys-groceries' });
    const s = await repo.loadState(db);
    expect(periodSummary(s, dec, 'USD').spending).toBe(3_000);
    expect(linesByEntry(s.postings).get(lunch)!.find((l) => l.ledgerKind === 'category')?.ledgerId).toBe('sys-groceries');
  });

  it('on the same arrays, a payment marked deleted, pending or re-amounted in place is seen at once', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 300_000);
    const card = b.account('Visa', 'credit_card', -20_000, { debt: { aprBp: 2_000 } });
    const st = b.statement({ accountId: card.id, statementDate: '2026-11-28', dueDate: '2026-12-25', statementBalanceMinor: 20_000, minimumPaymentMinor: 5_000 });
    const pay = b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 5_000, interestMinor: 300, date: '2026-12-05' });
    const s = b.state;
    const paid = () => statementProgress(s.statements.find((x) => x.id === st.id)!, s, TODAY, 5).paidMinor;
    expect(paid()).toBe(5_000); // builds the lookups
    pay.status = 'pending';
    expect(paid()).toBe(0);
    pay.status = 'posted';
    for (const l of s.postings.filter((p) => p.entryId === pay.id && p.ledgerKind === 'account')) l.amountMinor = Math.sign(l.amountMinor) * (l.amountMinor > 0 ? 8_000 : 8_300);
    expect(paid()).toBe(8_000);
    expect(chargesForDebt(card, s).interestMinor).toBe(300);
    pay.deletedAt = '2026-12-20T00:00:00.000Z';
    expect(paid()).toBe(0);
    expect(paymentsToDebt(card.id, s)).toEqual([]);
    expect(entriesById(s.entries).get(pay.id)?.deletedAt).toBeTruthy();
  });
});
