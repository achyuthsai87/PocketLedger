/**
 * Reference month, worked out by hand (cents), across two currencies.
 *   Checking (USD): 1,000.00 opening + 2,500.00 pay − 120.00 groceries − 300.00 to card (incl. 5.00 fee)
 *                   − 500.00 to savings − 200.00 sent to India + 30.00 refund = 2,410.00
 *   Card (USD):     −400.00 opening − 80.00 dinner + 295.00 paid                 = −185.00
 *   Savings (USD):  500.00
 *   INR account:    10,000.00 opening + 16,600.00 arrived (200 USD at 83)       = 26,600.00
 *   Net worth USD:  2,410.00 − 185.00 + 500.00 = 2,725.00
 *                 = opening 600.00 + income 2,500.00 − spending (120 + 80 + 5 − 30 = 175.00) − 200.00 sent abroad
 */
import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { checkBooks } from '@/domain/journal';
import { balancesByAccount } from '@/domain/ledger';
import { reconcilePreview } from '@/domain/reconcile';
import { periodSummary } from '@/domain/reports';
import { customPeriod } from '@/domain/dates';

function month() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 100_000);
  const card = b.account('Card', 'credit_card', -40_000);
  const sav = b.account('Savings', 'savings', 0);
  const inr = b.account('HDFC', 'checking', 1_000_000, { currencyCode: 'INR' });
  b.entry({ type: 'income', accountId: chk.id, amountMinor: 250_000, date: '2026-12-01', categoryId: 'sys-salary' });
  const groceries = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 12_000, date: '2026-12-02', categoryId: 'sys-groceries' });
  b.entry({ type: 'expense', accountId: card.id, amountMinor: 8_000, date: '2026-12-03', categoryId: 'sys-dining' });
  b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 29_500, feeMinor: 500, date: '2026-12-05' });
  b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 50_000, date: '2026-12-06' });
  b.transfer({ fromAccountId: chk.id, toAccountId: inr.id, amountMinor: 20_000, toAmountMinor: 1_660_000, date: '2026-12-07' });
  b.entry({ type: 'refund', accountId: chk.id, amountMinor: 3_000, date: '2026-12-08', categoryId: 'sys-groceries', refundOfId: groceries.id });
  b.entry({ type: 'expense', accountId: chk.id, amountMinor: 4_500, date: '2026-12-09', categoryId: 'sys-dining', status: 'pending' });
  return { b, chk, card, sav, inr };
}

describe('accounting reference month', () => {
  it('each balance matches the hand calculation', () => {
    const { b, chk, card, sav, inr } = month();
    const bal = balancesByAccount(b.state);
    expect([bal.get(chk.id), bal.get(card.id), bal.get(sav.id), bal.get(inr.id)]).toEqual([241_000, -18_500, 50_000, 2_660_000]);
  });

  it('double entry holds: every entry balances, and net worth = opening + income − spending + exchange', () => {
    const { b } = month();
    const r = checkBooks(b.state);
    expect(r.ok).toBe(true);
    expect(r.unbalanced).toEqual([]);
    const usd = r.currencies.find((c) => c.currency === 'USD')!;
    expect(usd).toMatchObject({ netWorthMinor: 272_500, openingMinor: 60_000, incomeMinor: 250_000, spendingMinor: 17_500, exchangeMinor: -20_000, equationHolds: true });
    const inr = r.currencies.find((c) => c.currency === 'INR')!;
    expect(inr).toMatchObject({ netWorthMinor: 2_660_000, exchangeMinor: 1_660_000, equationHolds: true });
  });

  it('reports agree: spending 175.00, and money sent abroad is not spending', () => {
    const { b } = month();
    const s = periodSummary(b.state, customPeriod('2026-12-01', '2026-12-31'), 'USD');
    expect({ income: s.income, spending: s.spending, refunds: s.refunds, fees: s.fees }).toEqual({ income: 250_000, spending: 17_500, refunds: 3_000, fees: 500 });
    expect(periodSummary(b.state, customPeriod('2026-12-01', '2026-12-31'), 'INR').spending).toBe(0);
  });

  it('reconciling: the bank shows 2,365.50 once the 45.00 dinner clears', () => {
    const { b, chk } = month();
    const pendingId = b.state.entries.at(-1)!.id;
    const before = reconcilePreview(chk, b.state, 236_500, '2026-12-10');
    expect(before).toMatchObject({ ledgerMinor: 241_000, differenceMinor: -4_500, pendingLeftMinor: -4_500 });
    const cleared = reconcilePreview(chk, b.state, 236_500, '2026-12-10', new Set([pendingId]));
    expect(cleared).toMatchObject({ ledgerMinor: 236_500, differenceMinor: 0, pendingLeftMinor: 0 });
  });
});
