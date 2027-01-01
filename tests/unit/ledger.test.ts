import { describe, expect, it } from 'vitest';
import { Book, readable } from '../helpers';
import { accountBalance, balanceBreakdown, totalsByCurrency } from '@/domain/ledger';
import { categoryTotals, periodSummary } from '@/domain/reports';
import { customPeriod, periodContaining } from '@/domain/dates';
import { impliedRate, ValidationError } from '@/domain/validation';

const DEC = periodContaining('month', '2026-12-15');
const bal = (b: Book, accId: string, opts = {}) => accountBalance(b.state.accounts.find((a) => a.id === accId)!, b.state, opts);
const usd = (b: Book) => totalsByCurrency(b.state).get('USD')!;
const dec = (b: Book) => periodSummary(b.state, DEC, 'USD');

describe('account balances', () => {
  it('rejects unsafe balances even when each posting is individually valid', () => {
    const b = new Book();
    const account = b.account('Checking', 'checking', 100);
    b.entry({ type: 'income', accountId: account.id, amountMinor: 1, date: '2026-12-01', categoryId: 'sys-salary' });
    b.state.postings.find(p => p.ledgerId === account.id)!.amountMinor = Number.MAX_SAFE_INTEGER;
    expect(() => bal(b, account.id)).toThrow(/too large/);
    expect(() => usd(b)).toThrow(/too large/);
  });

  it('keeps a card credit after overpayment in net worth', () => {
    const b = new Book();
    const cash = b.account('Checking', 'checking', 10000);
    const card = b.account('Visa', 'credit_card', -2000);
    b.transfer({ fromAccountId: cash.id, toAccountId: card.id, amountMinor: 2500, date: '2026-12-03' });
    expect(bal(b, card.id)).toBe(500);
    expect(usd(b).netWorth).toBe(8000);
  });

  it('opening balance + income - expense +/- transfer', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const sav = b.account('Savings', 'savings', 50_000);
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 200_000, date: '2026-12-01', categoryId: 'sys-salary' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 8_540, date: '2026-12-02', categoryId: 'sys-groceries' });
    b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 30_000, date: '2026-12-03' });
    expect(bal(b, chk.id)).toBe(100_000 + 200_000 - 8_540 - 30_000);
    expect(bal(b, sav.id)).toBe(80_000);
    const br = balanceBreakdown(chk, b.state);
    expect(br.opening + br.income + br.spending + br.transfersOut).toBe(br.balance);
    expect(br).toMatchObject({ opening: 100_000, income: 200_000, spending: -8_540, transfersOut: -30_000 });
  });

  it('returns null before the account existed instead of inventing history', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 1_000, { openingDate: '2026-06-01' });
    expect(bal(b, chk.id, { asOf: '2026-05-31' })).toBeNull();
    expect(bal(b, chk.id, { asOf: '2026-06-01' })).toBe(1_000);
  });

  it('pending entries are left out of the cleared balance and reports', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 10_000);
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 2_500, date: '2026-12-05', categoryId: 'sys-dining', status: 'pending' });
    expect(bal(b, chk.id)).toBe(10_000);
    expect(bal(b, chk.id, { includePending: true })).toBe(7_500);
    expect(dec(b).spending).toBe(0);
  });

  it('soft-deleted entries count nowhere', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 10_000);
    const tx = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 2_500, date: '2026-12-05', categoryId: 'sys-dining' });
    tx.deletedAt = '2026-12-06T00:00:00Z';
    expect(bal(b, chk.id)).toBe(10_000);
    expect(dec(b).spending).toBe(0);
  });
});

describe('transfers', () => {
  it('move balances without changing net worth, income or spending', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const sav = b.account('Savings', 'savings', 0);
    const before = usd(b).netWorth;
    b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 25_000, date: '2026-12-10' });
    const s = dec(b);
    expect(usd(b).netWorth).toBe(before);
    expect(s.income).toBe(0);
    expect(s.spending).toBe(0);
    expect(s.netCashFlow).toBe(0);
    expect(s.movedToSavings).toBe(25_000);
  });

  it('a transfer fee is the only part that counts as spending', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const sav = b.account('Savings', 'savings', 0);
    b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 25_000, feeMinor: 300, date: '2026-12-10' });
    expect(bal(b, chk.id)).toBe(100_000 - 25_000 - 300);
    expect(bal(b, sav.id)).toBe(25_000);
    expect(dec(b).spending).toBe(300);
    expect(dec(b).fees).toBe(300);
    expect(usd(b).netWorth).toBe(100_000 - 300);
  });

  it('rejects a transfer to the same account and mismatched currencies without an arriving amount', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const inr = b.account('India savings', 'savings', 0, { currencyCode: 'INR' });
    expect(() => b.transfer({ fromAccountId: chk.id, toAccountId: chk.id, amountMinor: 100, date: '2026-12-10' })).toThrow(ValidationError);
    expect(() => b.transfer({ fromAccountId: chk.id, toAccountId: inr.id, amountMinor: 10_000, date: '2026-12-10' })).toThrow(/arrives in INR/);
  });

  it('keeps both amounts of a cross-currency transfer and never adds currencies together', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const inr = b.account('India savings', 'savings', 0, { currencyCode: 'INR' });
    const t = b.transfer({ fromAccountId: chk.id, toAccountId: inr.id, amountMinor: 10_000, toAmountMinor: 845_000, date: '2026-12-10' });
    expect(bal(b, chk.id)).toBe(90_000);
    expect(bal(b, inr.id)).toBe(845_000);
    expect(impliedRate(10_000, 'USD', 845_000, 'INR')).toBe('84.500000');
    // Each currency balances on its own through "Currency exchange".
    expect(readable(b.lines(t.id))).toEqual([[inr.id, 845_000], ['eq-fx', 10_000], [chk.id, -10_000], ['eq-fx', -845_000]]);
    const totals = totalsByCurrency(b.state);
    expect(totals.get('USD')!.netWorth).toBe(90_000);
    expect(totals.get('INR')!.netWorth).toBe(845_000);
  });
});

describe('credit cards (debt module accounting rules)', () => {
  it('$80 card purchase: spending +80, card debt +80, bank unchanged', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const card = b.account('Visa', 'credit_card', 0);
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 8_000, date: '2026-12-04', categoryId: 'sys-groceries' });
    expect(dec(b).spending).toBe(8_000);
    expect(usd(b).creditCardDebt).toBe(8_000);
    expect(bal(b, chk.id)).toBe(100_000);
    expect(usd(b).cash).toBe(100_000);
  });

  it('$200 card payment: bank -200, debt -200, recorded as repayment, no second expense', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const card = b.account('Visa', 'credit_card', -50_000);
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 8_000, date: '2026-12-04', categoryId: 'sys-groceries' });
    const nwBefore = usd(b).netWorth;
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 20_000, date: '2026-12-20' });
    const s = dec(b);
    expect(bal(b, chk.id)).toBe(80_000);
    expect(usd(b).creditCardDebt).toBe(50_000 + 8_000 - 20_000);
    expect(s.spending).toBe(8_000);
    expect(s.debtRepayments).toBe(20_000);
    expect(s.netCashFlow).toBe(-8_000);
    expect(usd(b).netWorth).toBe(nwBefore);
  });

  it('$25 interest and an annual fee: interest/fee expense and more owed', () => {
    const b = new Book();
    const card = b.account('Visa', 'credit_card', -100_000);
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 2_500, date: '2026-12-15', categoryId: 'sys-interest' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 9_500, date: '2026-12-15', categoryId: 'sys-fees' });
    const s = dec(b);
    expect(s.interest).toBe(2_500);
    expect(s.fees).toBe(9_500);
    expect(s.spending).toBe(12_000);
    expect(usd(b).creditCardDebt).toBe(112_000);
  });

  it('$40 refund on the card: less spending in the same category, less debt, not income', () => {
    const b = new Book();
    const card = b.account('Visa', 'credit_card', 0);
    const buy = b.entry({ type: 'expense', accountId: card.id, amountMinor: 12_000, date: '2026-12-04', categoryId: 'sys-shopping' });
    b.entry({ type: 'refund', accountId: card.id, amountMinor: 4_000, date: '2026-12-09', categoryId: 'sys-shopping', refundOfId: buy.id });
    const s = dec(b);
    expect(s.income).toBe(0);
    expect(s.refunds).toBe(4_000);
    expect(s.spending).toBe(8_000);
    expect(usd(b).creditCardDebt).toBe(8_000);
    expect(categoryTotals(b.state, DEC, 'USD', 'expense')).toEqual([{ categoryId: 'sys-shopping', amountMinor: 8_000 }]);
  });

  it('refunds can never add up to more than the purchase', () => {
    const b = new Book();
    const card = b.account('Visa', 'credit_card', 0);
    const buy = b.entry({ type: 'expense', accountId: card.id, amountMinor: 5_000, date: '2026-12-04', categoryId: 'sys-shopping' });
    b.entry({ type: 'refund', accountId: card.id, amountMinor: 3_000, date: '2026-12-05', categoryId: 'sys-shopping', refundOfId: buy.id });
    expect(() => b.entry({ type: 'refund', accountId: card.id, amountMinor: 2_001, date: '2026-12-06', categoryId: 'sys-shopping', refundOfId: buy.id })).toThrow(/more than the original/);
    expect(() => b.entry({ type: 'refund', accountId: card.id, amountMinor: 2_000, date: '2026-12-06', categoryId: 'sys-shopping', refundOfId: buy.id })).not.toThrow();
  });

  it('a payment larger than what is owed leaves the card in credit', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const card = b.account('Visa', 'credit_card', -10_000);
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 15_000, date: '2026-12-10' });
    expect(usd(b).creditCardDebt).toBe(-5_000);
    expect(bal(b, card.id)).toBe(5_000);
  });

  it('a loan payment split into principal and interest counts only the interest as spending', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const loan = b.account('Car loan', 'auto_loan', -300_000);
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 12_000, interestMinor: 3_000, date: '2026-12-01' });
    const s = dec(b);
    expect(bal(b, chk.id)).toBe(100_000 - 15_000);
    expect(usd(b).loanDebt).toBe(288_000);
    expect(s.spending).toBe(3_000);
    expect(s.interest).toBe(3_000);
    expect(s.debtRepayments).toBe(12_000);
  });

  it('interest can only be part of a payment to a card or loan', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const sav = b.account('Savings', 'savings', 0);
    expect(() => b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 100, interestMinor: 10, date: '2026-12-01' })).toThrow(/card or loan/);
  });

  it('nothing is double-counted across a realistic month', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 150_000);
    const sav = b.account('Savings', 'savings', 50_000);
    const card = b.account('Visa', 'credit_card', -20_000);
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 200_000, date: '2026-12-01', categoryId: 'sys-salary' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 8_540, date: '2026-12-02', categoryId: 'sys-groceries' });
    b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 30_000, date: '2026-12-03' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 5_000, date: '2026-12-04', categoryId: 'sys-dining' });
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 20_000, date: '2026-12-20' });
    const s = dec(b);
    const t = usd(b);
    expect(s.income).toBe(200_000);
    expect(s.spending).toBe(13_540);
    expect(s.netCashFlow).toBe(186_460);
    expect(s.savingsRate).toBeCloseTo(0.9323, 4);
    expect(bal(b, chk.id)).toBe(150_000 + 200_000 - 8_540 - 30_000 - 20_000);
    expect(t.cash).toBe(291_460 + 80_000);
    expect(t.creditCardDebt).toBe(5_000);
    expect(t.netWorth).toBe(150_000 + 50_000 - 20_000 + 200_000 - 13_540);
  });
});

describe('reports', () => {
  it('savings rate is N/A without income and negative when spending exceeds income', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 1_000, date: '2026-12-02', categoryId: 'sys-dining' });
    expect(dec(b).savingsRate).toBeNull();
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 500, date: '2026-12-03', categoryId: 'sys-tips' });
    expect(dec(b).savingsRate).toBe(-1);
  });

  it('a split purchase reports each category and sums exactly', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 6_001, date: '2026-12-02', splits: [{ categoryId: 'sys-groceries', amountMinor: 4_000 }, { categoryId: 'sys-household', amountMinor: 2_001 }] });
    expect(categoryTotals(b.state, DEC, 'USD', 'expense')).toEqual([
      { categoryId: 'sys-groceries', amountMinor: 4_000 },
      { categoryId: 'sys-household', amountMinor: 2_001 },
    ]);
    expect(() => b.entry({ type: 'expense', accountId: chk.id, amountMinor: 6_000, date: '2026-12-02', splits: [{ categoryId: 'sys-groceries', amountMinor: 4_000 }, { categoryId: 'sys-household', amountMinor: 1_999 }] })).toThrow(/add up exactly/);
  });

  it('moving a transaction across a month boundary moves it between reports', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const tx = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 2_000, date: '2026-11-30', categoryId: 'sys-dining' });
    const nov = periodContaining('month', '2026-11-30');
    expect(periodSummary(b.state, nov, 'USD').spending).toBe(2_000);
    expect(dec(b).spending).toBe(0);
    tx.date = '2026-12-01';
    expect(periodSummary(b.state, nov, 'USD').spending).toBe(0);
    expect(dec(b).spending).toBe(2_000);
  });

  it('custom periods are inclusive of both ends', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 0);
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 100, date: '2026-12-01', categoryId: 'sys-tips' });
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 200, date: '2026-12-07', categoryId: 'sys-tips' });
    expect(periodSummary(b.state, customPeriod('2026-12-01', '2026-12-07'), 'USD').income).toBe(300);
    expect(periodSummary(b.state, customPeriod('2026-12-02', '2026-12-06'), 'USD').income).toBe(0);
  });

  it('adjustments correct a balance without being income or spending', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 10_000);
    b.entry({ type: 'adjustment', accountId: chk.id, amountMinor: 1_234, date: '2026-12-10', direction: 'out' });
    expect(bal(b, chk.id)).toBe(8_766);
    expect(dec(b).spending).toBe(0);
    expect(dec(b).income).toBe(0);
  });
});

describe('entry validation', () => {
  it('rejects zero amounts, dates before the account starts and mismatched categories', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 0, { openingDate: '2026-12-01' });
    expect(() => b.entry({ type: 'expense', accountId: chk.id, amountMinor: 0, date: '2026-12-02', categoryId: 'sys-dining' })).toThrow(/above zero/);
    expect(() => b.entry({ type: 'expense', accountId: chk.id, amountMinor: 100, date: '2026-11-30', categoryId: 'sys-dining' })).toThrow(/starts on/);
    expect(() => b.entry({ type: 'income', accountId: chk.id, amountMinor: 100, date: '2026-12-02', categoryId: 'sys-dining' })).toThrow(/income category/);
    expect(() => b.entry({ type: 'expense', accountId: chk.id, amountMinor: 100, date: '2026-12-02', categoryId: 'sys-salary' })).toThrow(/spending category/);
  });

  it('archived accounts take no new entries', () => {
    const b = new Book();
    const chk = b.account('Old', 'checking', 0, { isArchived: true });
    expect(() => b.entry({ type: 'expense', accountId: chk.id, amountMinor: 100, date: '2026-12-02', categoryId: 'sys-dining' })).toThrow(/archived/);
  });
});
