import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { accountBalance, totalsByCurrency } from '@/domain/ledger';
import { cardSnapshot, chargesForDebt, creditLimitOn, overallUtilization, statementProgress, upcomingPayments } from '@/domain/debt';
import { validateAccountInput } from '@/domain/validation';

const limits = (...l: [string, number][]) => ({ debt: { creditLimits: l.map(([effectiveDate, limitMinor]) => ({ effectiveDate, limitMinor })) } });

describe('credit utilization', () => {
  it('matches the example: $1,500 of $5,000 is 30% with $3,500 available', () => {
    const b = new Book();
    const card = b.account('Example', 'credit_card', -150_000, limits(['2026-01-01', 500_000]));
    const snap = cardSnapshot(card, accountBalance(card, b.state)!, '2026-12-12');
    expect(snap.owedMinor).toBe(150_000);
    expect(snap.availableMinor).toBe(350_000);
    expect(snap.utilization).toBeCloseTo(0.3, 10);
  });

  it('is unavailable (not a divide-by-zero) with a zero or missing limit', () => {
    const b = new Book();
    const zero = b.account('Zero', 'credit_card', -1_000, limits(['2026-01-01', 0]));
    const none = b.account('None', 'credit_card', -1_000);
    expect(cardSnapshot(zero, -1_000, '2026-12-12').utilization).toBeNull();
    expect(cardSnapshot(none, -1_000, '2026-12-12')).toMatchObject({ utilization: null, availableMinor: null, limitMinor: null });
  });

  it('overall utilization only uses cards with a limit, and says how many were left out', () => {
    const o = overallUtilization([
      { owedMinor: 100_000, limitMinor: 500_000, availableMinor: 400_000, utilization: 0.2 },
      { owedMinor: 50_000, limitMinor: 500_000, availableMinor: 450_000, utilization: 0.1 },
      { owedMinor: 70_000, limitMinor: null, availableMinor: null, utilization: null },
    ]);
    expect(o.utilization).toBeCloseTo(0.15, 10);
    expect(o.excludedCards).toBe(1);
    expect(overallUtilization([]).utilization).toBeNull();
  });

  it('uses the limit in force on each date after the limit changes', () => {
    const b = new Book();
    const card = b.account('Visa', 'credit_card', 0, limits(['2026-01-01', 300_000], ['2026-09-15', 500_000]));
    expect(creditLimitOn(card, '2026-09-14')).toBe(300_000);
    expect(creditLimitOn(card, '2026-09-15')).toBe(500_000);
    expect(creditLimitOn(card, '2025-12-31')).toBeNull();
  });

  it('an overpaid card shows 0% used and more than the limit available', () => {
    const b = new Book();
    const card = b.account('Visa', 'credit_card', 0, limits(['2026-01-01', 100_000]));
    const snap = cardSnapshot(card, 2_000, '2026-12-12');
    expect(snap.utilization).toBe(0);
    expect(snap.availableMinor).toBe(102_000);
  });

  it('never accepts a full card number', () => {
    const base = { name: 'Visa', accountType: 'credit_card' as const, currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' };
    expect(validateAccountInput({ ...base, debt: { last4: '4242424242424242' } }).last4).toMatch(/last 4/);
    expect(validateAccountInput({ ...base, debt: { last4: '4242' } }).last4).toBeUndefined();
  });

  it('lets a card start in credit, but not a loan', () => {
    const card = { name: 'Visa', accountType: 'credit_card' as const, currencyCode: 'USD', openingBalanceMinor: 4_500, openingDate: '2026-01-01' };
    expect(validateAccountInput(card).openingBalanceMinor).toBeUndefined();
    expect(validateAccountInput({ ...card, name: 'Car', accountType: 'auto_loan' }).openingBalanceMinor).toMatch(/what you owe/);
    const b = new Book();
    const visa = b.account('Visa', 'credit_card', 4_500);
    const s = cardSnapshot(visa, accountBalance(visa, b.state) ?? 0, '2026-06-01');
    expect(s.owedMinor).toBe(-4_500); // negative: in credit
    expect(s.utilization).toBe(s.limitMinor ? 0 : null);
  });
});

describe('statements and payments', () => {
  const setup = () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const card = b.account('Visa', 'credit_card', -150_000, limits(['2026-01-01', 500_000]));
    const st = b.statement({ accountId: card.id, statementDate: '2026-12-01', statementBalanceMinor: 120_000, minimumPaymentMinor: 4_000, dueDate: '2026-12-26' });
    return { b, chk, card, st };
  };
  const status = (b: Book, st: { id: string }, today: string) => statementProgress(b.state.statements.find((s) => s.id === st.id)!, b.state, today, 5);

  it('moves from upcoming to due as the deadline approaches', () => {
    const { b, st } = setup();
    expect(status(b, st, '2026-12-12').status).toBe('upcoming');
    expect(status(b, st, '2026-12-21').status).toBe('due');
    expect(status(b, st, '2026-12-26').status).toBe('due');
  });

  it('combines several partial payments toward one statement', () => {
    const { b, chk, card, st } = setup();
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 4_000, date: '2026-12-10', statementId: st.id });
    let p = status(b, st, '2026-12-12');
    expect(p.status).toBe('partially_paid');
    expect(p.remainingMinor).toBe(116_000);
    expect(p.remainingMinimumMinor).toBe(0);
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 116_000, date: '2026-12-20', statementId: st.id });
    p = status(b, st, '2026-12-21');
    expect(p.status).toBe('paid');
    expect(p.paidMinor).toBe(120_000);
    expect(p.remainingMinor).toBe(0);
  });

  it('is overdue when the minimum was not paid by the due date', () => {
    const { b, chk, card, st } = setup();
    expect(status(b, st, '2026-12-27').status).toBe('overdue');
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 4_000, date: '2026-12-28', statementId: st.id });
    // Paid late: still overdue for that cycle, never silently "fixed".
    expect(status(b, st, '2026-12-28').status).toBe('overdue');
  });

  it('a payment above the statement but below the current balance pays the statement only', () => {
    const { b, chk, card, st } = setup();
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 130_000, date: '2026-12-15', statementId: st.id });
    expect(status(b, st, '2026-12-16').status).toBe('paid');
    expect(totalsByCurrency(b.state).get('USD')!.creditCardDebt).toBe(20_000);
  });

  it('a zero card balance alone never marks a statement paid', () => {
    const { b, chk, card, st } = setup();
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 150_000, date: '2026-11-28' }); // before the bill closed
    expect(accountBalance(card, b.state)).toBe(0);
    const p = status(b, st, '2026-12-16');
    expect(p.status).toBe('upcoming');
    expect(p.paidMinor).toBe(0);
    expect(p.remainingMinor).toBe(120_000);
  });

  it('a payment pays the latest bill closed before it, linked or not', () => {
    const { b, chk, card, st } = setup();
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 50_000, date: '2026-12-15' }); // not linked
    const p = status(b, st, '2026-12-16');
    expect(p.status).toBe('partially_paid');
    expect(p.remainingMinor).toBe(70_000);
  });

  it('an unpaid bill is carried into the next one, so it is never owed twice', () => {
    const { b, chk, card, st } = setup();
    const next = b.statement({ accountId: card.id, statementDate: '2027-01-01', statementBalanceMinor: 160_000, minimumPaymentMinor: 6_000, dueDate: '2027-01-26' });
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 30_000, date: '2027-01-05', statementId: st.id }); // late, after the next bill
    expect(status(b, st, '2027-01-06').status).toBe('carried');
    expect(status(b, next, '2027-01-06').paidMinor).toBe(30_000);
    const due = upcomingPayments(b.state, '2027-01-06', 5, 60).filter((r) => r.accountId === card.id);
    expect(due.map((r) => r.statementId)).toEqual([next.id]);
  });

  it('sums interest and fees for one debt, including portions paid with a loan payment', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const card = b.account('Visa', 'credit_card', -100_000);
    const loan = b.account('Student loan', 'student_loan', -900_000);
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 2_500, date: '2026-12-01', categoryId: 'sys-interest' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 3_900, date: '2026-12-01', categoryId: 'sys-fees' });
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 20_000, interestMinor: 6_000, date: '2026-12-05' });
    expect(chargesForDebt(card, b.state)).toEqual({ interestMinor: 2_500, feesMinor: 3_900 });
    expect(chargesForDebt(loan, b.state)).toEqual({ interestMinor: 6_000, feesMinor: 0 });
  });
});

describe('payment reminders', () => {
  it('reports overdue, due today, due soon and upcoming in date order', async () => {
    const { upcomingPayments } = await import('@/domain/debt');
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const a = b.account('Card A', 'credit_card', -100_000);
    const c = b.account('Card B', 'credit_card', -50_000);
    b.statement({ accountId: a.id, statementDate: '2026-11-15', statementBalanceMinor: 100_000, minimumPaymentMinor: 3_500, dueDate: '2026-12-10' });
    b.statement({ accountId: c.id, statementDate: '2026-11-20', statementBalanceMinor: 50_000, minimumPaymentMinor: 2_500, dueDate: '2026-12-15' });
    const r = upcomingPayments(b.state, '2026-12-12', 5);
    expect(r.map((x) => [x.accountId === a.id ? 'A' : 'B', x.status, x.amountMinor])).toEqual([['A', 'overdue', 3_500], ['B', 'due_soon', 2_500]]);
    // Paying B's minimum switches its reminder to the statement remainder.
    b.transfer({ fromAccountId: chk.id, toAccountId: c.id, amountMinor: 2_500, date: '2026-12-12', statementId: b.state.statements[1]!.id });
    const r2 = upcomingPayments(b.state, '2026-12-12', 5).find((x) => x.accountId === c.id)!;
    expect(r2).toMatchObject({ label: 'statement_balance', amountMinor: 47_500 });
  });

  it('estimates a card’s next due date from its due day when no statement is recorded', async () => {
    const { upcomingPayments } = await import('@/domain/debt');
    const b = new Book();
    b.account('Card', 'credit_card', -10_000, { debt: { paymentDueDay: 31, minimumPaymentMinor: 2_500 } });
    const [r] = upcomingPayments(b.state, '2027-02-10', 5);
    expect(r).toMatchObject({ dueDate: '2027-02-28', source: 'estimate', status: 'upcoming' });
    expect(upcomingPayments(b.state, '2027-02-27', 5)[0]).toMatchObject({ status: 'due_soon' });
  });

  it('advances a loan schedule per recorded payment, counting late payments', async () => {
    const { upcomingPayments } = await import('@/domain/debt');
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const loan = b.account('Car loan', 'auto_loan', -300_000, { debt: { nextPaymentDate: '2026-11-30', paymentFrequency: 'monthly', minimumPaymentMinor: 15_000 } });
    expect(upcomingPayments(b.state, '2026-12-12', 5)[0]).toMatchObject({ dueDate: '2026-11-30', status: 'overdue' });
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 15_000, date: '2026-12-03' }); // late
    expect(upcomingPayments(b.state, '2026-12-12', 5)[0]).toMatchObject({ dueDate: '2026-12-30', status: 'upcoming' });
  });

  it('with a rate, a loan’s installments pay interest first, so the last one is later and larger', async () => {
    const { upcomingPayments } = await import('@/domain/debt');
    const b = new Book();
    b.account('Loan', 'personal_loan', -100_000, { debt: { nextPaymentDate: '2026-12-30', paymentFrequency: 'monthly', minimumPaymentMinor: 40_000, aprBp: 1200 } });
    const plan = upcomingPayments(b.state, '2026-12-12', 5, 200).map((p) => [p.dueDate, p.amountMinor]);
    // 1% a month: 1,000.00 owed → 400 (10.00 interest) leaves 610.00 → 400 (6.10) leaves 216.10 → 216.10 + 2.16.
    expect(plan).toEqual([['2026-12-30', 40_000], ['2027-01-30', 40_000], ['2027-02-28', 21_826]]);
  });

  it('a small extra payment does not count as the installment; partial payments add up', async () => {
    const { upcomingPayments } = await import('@/domain/debt');
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const loan = b.account('Car loan', 'auto_loan', -300_000, { debt: { nextPaymentDate: '2026-11-30', paymentFrequency: 'monthly', minimumPaymentMinor: 15_000 } });
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 2_000, date: '2026-12-03' });
    // $20 of a $150 installment: still the November installment, $130 left.
    expect(upcomingPayments(b.state, '2026-12-12', 5)[0]).toMatchObject({ dueDate: '2026-11-30', status: 'overdue', amountMinor: 13_000 });
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 13_000, date: '2026-12-05' });
    expect(upcomingPayments(b.state, '2026-12-12', 5)[0]).toMatchObject({ dueDate: '2026-12-30', amountMinor: 15_000 });
    // Double payment covers two installments.
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 30_000, date: '2026-12-06' });
    expect(upcomingPayments(b.state, '2027-01-02', 5, 90)[0]).toMatchObject({ dueDate: '2027-02-28' });
  });

  it('without a known installment amount, each payment still counts as one', async () => {
    const { upcomingPayments } = await import('@/domain/debt');
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const loan = b.account('Loan', 'personal_loan', -100_000, { debt: { nextPaymentDate: '2026-11-30', paymentFrequency: 'monthly' } });
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 500, date: '2026-12-03' });
    expect(upcomingPayments(b.state, '2026-12-12', 5)[0]).toMatchObject({ dueDate: '2026-12-30', amountMinor: null });
  });

  it('ignores archived accounts and debts without dates', async () => {
    const { upcomingPayments } = await import('@/domain/debt');
    const b = new Book();
    b.account('Card', 'credit_card', -10_000);
    b.account('Old', 'credit_card', -10_000, { isArchived: true, debt: { paymentDueDay: 5 } });
    expect(upcomingPayments(b.state, '2026-12-12', 5)).toEqual([]);
  });
});

describe('card estimate and payments already made', () => {
  it('counts a payment made since the previous due date toward the estimated minimum', async () => {
    const { upcomingPayments } = await import('@/domain/debt');
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const card = b.account('Card', 'credit_card', -50_000, { debt: { paymentDueDay: 20, minimumPaymentMinor: 2_500 } });
    expect(upcomingPayments(b.state, '2026-12-12', 10)[0]).toMatchObject({ source: 'estimate', dueDate: '2026-12-20', amountMinor: 2_500 });
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 1_000, date: '2026-12-05' });
    expect(upcomingPayments(b.state, '2026-12-12', 10)[0]).toMatchObject({ amountMinor: 1_500 }); // $10 of the $25 is paid
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 1_500, date: '2026-12-06' });
    expect(upcomingPayments(b.state, '2026-12-12', 10)[0]).toMatchObject({ source: 'estimate', amountMinor: 0 }); // the minimum is met: still the next date, with nothing left to pay
  });

  it('ignores payments from before the previous due date, and never asks for more than is owed', async () => {
    const { upcomingPayments } = await import('@/domain/debt');
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const card = b.account('Card', 'credit_card', -50_000, { debt: { paymentDueDay: 20, minimumPaymentMinor: 2_500 } });
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 2_500, date: '2026-11-19' }); // paid last month's
    expect(upcomingPayments(b.state, '2026-12-12', 10)[0]).toMatchObject({ amountMinor: 2_500 });
    const small = new Book();
    small.account('Small', 'credit_card', -1_000, { debt: { paymentDueDay: 20, minimumPaymentMinor: 2_500 } });
    expect(upcomingPayments(small.state, '2026-12-12', 10)[0]).toMatchObject({ amountMinor: 1_000 });
  });
});

describe('debt payments across currencies', () => {
  it('keeps source charges separate from the card’s own charges', () => {
    const b = new Book();
    const checking = b.account('Checking', 'checking', 100_000);
    const card = b.account('Visa', 'credit_card', -500_000, { currencyCode: 'INR' });
    b.transfer({ fromAccountId: checking.id, toAccountId: card.id, amountMinor: 1000,
      toAmountMinor: 84_500, interestMinor: 200, feeMinor: 50, date: '2026-12-02' });
    expect(accountBalance(checking, b.state)).toBe(98_750);
    expect(accountBalance(card, b.state)).toBe(-415_500);
    expect(chargesForDebt(card, b.state)).toEqual({ interestMinor: 0, feesMinor: 0 });
  });

  it('does not let foreign fees or interest clear a partially paid installment', () => {
    const b = new Book();
    const checking = b.account('Checking', 'checking', 100_000);
    const loan = b.account('Loan', 'auto_loan', -300_000, { currencyCode: 'INR',
      debt: { nextPaymentDate: '2026-11-30', paymentFrequency: 'monthly', minimumPaymentMinor: 15_000 } });
    b.transfer({ fromAccountId: checking.id, toAccountId: loan.id, amountMinor: 175,
      toAmountMinor: 14_950, interestMinor: 25, feeMinor: 25, date: '2026-11-29' });
    expect(upcomingPayments(b.state, '2026-12-01', 5)[0]).toMatchObject({
      dueDate: '2026-11-30', amountMinor: 50, currency: 'INR', status: 'overdue',
    });
  });
});
