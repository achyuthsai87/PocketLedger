import { describe, expect, it } from 'vitest';
import { pendingOnAccount, reconcilePreview, statementCheck } from '@/domain/reconcile';
import { Book } from '../helpers';

function setup() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 100_000);
  b.entry({ type: 'expense', accountId: chk.id, amountMinor: 2_000, date: '2026-12-02', categoryId: 'sys-groceries' }); // posted
  const pend = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 5_000, date: '2026-12-04', categoryId: 'sys-dining', status: 'pending' });
  return { b, chk, pend };
}

describe('reconcile preview', () => {
  it('compares the bank with the cleared balance only; pending is listed but not counted', () => {
    const { b, chk, pend } = setup();
    const p = reconcilePreview(chk, b.state, 98_000, '2026-12-10');
    expect(p.ledgerMinor).toBe(98_000);
    expect(p.differenceMinor).toBe(0);
    expect(p.pending.map((x) => x.entry.id)).toEqual([pend.id]);
    expect(p.pendingLeftMinor).toBe(-5_000);
  });

  it('marking a pending entry as cleared moves it into the balance, so it is not also absorbed by the adjustment', () => {
    const { b, chk, pend } = setup();
    // The bank has already posted the $50 dining charge: its balance is $930.
    const without = reconcilePreview(chk, b.state, 93_000, '2026-12-10');
    expect(without.differenceMinor).toBe(-5_000); // would be recorded as an adjustment, then the charge counted again later
    const withIt = reconcilePreview(chk, b.state, 93_000, '2026-12-10', new Set([pend.id]));
    expect(withIt.ledgerMinor).toBe(93_000);
    expect(withIt.differenceMinor).toBe(0);
    expect(withIt.pendingLeftMinor).toBe(0);
  });

  it('ignores pending entries dated after the reconcile date, and deleted or voided ones', () => {
    const { b, chk, pend } = setup();
    expect(pendingOnAccount(chk.id, b.state, '2026-12-03')).toEqual([]);
    b.state.entries.find((e) => e.id === pend.id)!.deletedAt = '2026-12-05T00:00:00Z';
    expect(pendingOnAccount(chk.id, b.state, '2026-12-10')).toEqual([]);
  });

  it('works for a card: the bank’s owed amount is negative in the ledger’s sign', () => {
    const b = new Book();
    const card = b.account('Visa', 'credit_card', -20_000);
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 3_000, date: '2026-12-02', categoryId: 'sys-shopping' });
    const p = reconcilePreview(card, b.state, -23_500, '2026-12-10');
    expect(p.ledgerMinor).toBe(-23_000);
    expect(p.differenceMinor).toBe(-500); // 5.00 more owed than recorded
  });
});

describe('statement check', () => {
  function card() {
    const b = new Book();
    const visa = b.account('Visa', 'credit_card', 0);
    b.entry({ type: 'expense', accountId: visa.id, amountMinor: 40_000, date: '2026-11-10', categoryId: 'sys-shopping' });
    b.entry({ type: 'expense', accountId: visa.id, amountMinor: 9_999, date: '2026-12-05', categoryId: 'sys-shopping' }); // after the statement
    return { b, visa };
  }
  const st = (b: Book, visa: { id: string }, o = {}) => b.statement({ accountId: visa.id, statementDate: '2026-11-30', statementBalanceMinor: 40_000, minimumPaymentMinor: 2_500, dueDate: '2026-12-25', ...o });

  it('agrees when the statement balance equals what the books owed on the statement date', () => {
    const { b, visa } = card();
    const c = statementCheck(visa, st(b, visa), b.state);
    expect(c.owedPerBooksMinor).toBe(40_000);
    expect(c).toMatchObject({ status: 'matches', differenceMinor: 0 });
  });

  it('says how far apart they are when they differ', () => {
    const { b, visa } = card();
    const c = statementCheck(visa, st(b, visa, { statementBalanceMinor: 41_250 }), b.state);
    expect(c).toMatchObject({ status: 'differs', differenceMinor: 1_250 });
  });

  it('knows which interest and fees are still unrecorded', () => {
    const { b, visa } = card();
    const s = st(b, visa, { statementBalanceMinor: 40_000, interestChargedMinor: 800, feesChargedMinor: 3_900 });
    expect(statementCheck(visa, s, b.state)).toMatchObject({ interest: { missingMinor: 800 }, fees: { missingMinor: 3_900 } });
    b.entry({ type: 'expense', accountId: visa.id, amountMinor: 800, date: '2026-11-30', categoryId: 'sys-interest', statementId: s.id });
    expect(statementCheck(visa, s, b.state).interest).toMatchObject({ recordedMinor: 800, missingMinor: 0 });
  });
});
