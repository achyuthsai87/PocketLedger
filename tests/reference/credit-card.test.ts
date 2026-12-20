/**
 * Reference scenario, worked out by hand (amounts in cents), not with PocketLedger's formulas.
 * A card that closes on the 25th, due on the 20th of the next month.
 */
import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { cardMinimum, statementProgress, upcomingPayments } from '@/domain/debt';
import { accountBalance } from '@/domain/ledger';
import { statementCheck } from '@/domain/reconcile';

function october() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 500_000);
  const card = b.account('Card', 'credit_card', 0, { openingDate: '2026-10-01', debt: { aprBp: 2_400, minimumPaymentMinor: 2_500, minimumRateBp: 300, paymentDueDay: 20, statementCloseDay: 25 } });
  // October: 500.00 + 300.00 − 100.00 refund = 700.00 on the statement that closes Oct 25.
  b.entry({ type: 'expense', accountId: card.id, amountMinor: 50_000, date: '2026-10-05', categoryId: 'sys-shopping' });
  const shoes = b.entry({ type: 'expense', accountId: card.id, amountMinor: 30_000, date: '2026-10-12', categoryId: 'sys-shopping' });
  b.entry({ type: 'refund', accountId: card.id, amountMinor: 10_000, date: '2026-10-15', categoryId: 'sys-shopping', refundOfId: shoes.id });
  // 3% of 700.00 = 21.00, below the 25.00 floor: the statement's minimum is 25.00.
  const st = b.statement({ accountId: card.id, statementDate: '2026-10-25', dueDate: '2026-11-20', statementBalanceMinor: 70_000, minimumPaymentMinor: 2_500 });
  return { b, chk, card, st };
}
const pay = (b: Book, from: string, to: string, amountMinor: number, date: string) => b.transfer({ fromAccountId: from, toAccountId: to, amountMinor, date });

describe('credit card reference scenario', () => {
  it('the statement matches the books: 700.00 owed at close', () => {
    const { b, card, st } = october();
    expect(-(accountBalance(card, b.state, { asOf: '2026-10-25' }) ?? 0)).toBe(70_000);
    expect(statementCheck(card, st, b.state)).toMatchObject({ owedPerBooksMinor: 70_000, differenceMinor: 0, status: 'matches' });
    expect(cardMinimum(card.debt, 70_000)).toBe(2_500);
  });

  it('a partial payment leaves 690.00 and 15.00 of the minimum', () => {
    const { b, chk, card, st } = october();
    pay(b, chk.id, card.id, 1_000, '2026-11-05');
    const p = statementProgress(st, b.state, '2026-11-10', 5);
    expect(p).toMatchObject({ paidMinor: 1_000, remainingMinor: 69_000, remainingMinimumMinor: 1_500, status: 'partially_paid' });
    const due = upcomingPayments(b.state, '2026-11-10', 5).find((x) => x.accountId === card.id)!;
    expect(due).toMatchObject({ dueDate: '2026-11-20', amountMinor: 1_500, label: 'minimum' });
  });

  it('the rest paid before the due date marks it paid', () => {
    const { b, chk, card, st } = october();
    pay(b, chk.id, card.id, 1_000, '2026-11-05');
    pay(b, chk.id, card.id, 69_000, '2026-11-18');
    expect(statementProgress(st, b.state, '2026-11-21', 5)).toMatchObject({ paidMinor: 70_000, remainingMinor: 0, status: 'paid' });
  });

  it('a payment on the closing day is already in that statement’s balance, so it doesn’t pay it again', () => {
    const { b, chk, card } = october();
    // Oct 25: 50.00 paid on the closing day. The statement then reads 650.00, not 700.00.
    pay(b, chk.id, card.id, 5_000, '2026-10-25');
    const st2 = { ...b.state.statements[0]!, statementBalanceMinor: 65_000 };
    b.state.statements[0] = st2;
    expect(statementCheck(card, st2, b.state).status).toBe('matches');
    // Nothing has been paid toward the 650.00 yet.
    expect(statementProgress(st2, b.state, '2026-11-01', 5)).toMatchObject({ paidMinor: 0, remainingMinor: 65_000 });
  });

  it('missing the minimum makes it overdue; the next statement carries it', () => {
    const { b, card, st } = october();
    expect(statementProgress(st, b.state, '2026-11-21', 5).status).toBe('overdue');
    // Nov 25 statement: 700.00 carried + 14.00 interest (2% a month on 700.00) = 714.00.
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 1_400, date: '2026-11-25', categoryId: 'sys-interest' });
    const next = b.statement({ accountId: card.id, statementDate: '2026-11-25', dueDate: '2026-12-20', statementBalanceMinor: 71_400, minimumPaymentMinor: 2_500 });
    expect(statementCheck(card, next, b.state).status).toBe('matches');
    expect(statementProgress(st, b.state, '2026-11-26', 5).status).toBe('carried');
    expect(statementProgress(next, b.state, '2026-11-26', 5)).toMatchObject({ remainingMinor: 71_400, status: 'upcoming' });
  });

  it('a payment on the next closing day still pays the older statement', () => {
    const { b, chk, card, st } = october();
    pay(b, chk.id, card.id, 70_000, '2026-11-25');
    b.statement({ accountId: card.id, statementDate: '2026-11-25', dueDate: '2026-12-20', statementBalanceMinor: 0, minimumPaymentMinor: 0 });
    expect(statementProgress(st, b.state, '2026-11-26', 5)).toMatchObject({ paidMinor: 70_000, status: 'paid' });
  });
});

