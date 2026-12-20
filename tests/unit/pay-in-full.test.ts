/**
 * A card statement whose minimum is paid but whose balance isn't: nothing is held back for it, but it is
 * listed everywhere payments are listed ("Pay in full to avoid interest"), so interest isn't a surprise.
 * Visa at 24.99%: statement 347.16, minimum 35.00 paid Dec 5, 312.16 left, due Dec 25. Today Dec 20.
 */
import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { cashForecast } from '@/domain/cashForecast';
import { DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { paymentListed, paymentRequired, payInFull, payInFullNote, upcomingPayments } from '@/domain/debt';
import { safeToSpend, type SafeToSpendInput } from '@/domain/safeToSpend';

const TODAY = '2026-12-20';

function visa(aprBp = 2_499) {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 200_000);
  const card = b.account('Visa', 'credit_card', -34_716, { debt: { aprBp, minimumPaymentMinor: 3_500, paymentDueDay: 25, statementCloseDay: 28 } });
  b.statement({ accountId: card.id, statementDate: '2026-11-28', dueDate: '2026-12-25', statementBalanceMinor: 34_716, minimumPaymentMinor: 3_500 });
  b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 3_500, date: '2026-12-05' });
  const input: SafeToSpendInput = { state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, payday: null };
  return { b, chk, card, input };
}

describe('a statement with its minimum paid', () => {
  it('is reported as the rest to pay in full, not as a required payment', () => {
    const { b, card } = visa();
    const p = upcomingPayments(b.state, TODAY, 5).find((x) => x.accountId === card.id)!;
    expect(p).toMatchObject({ label: 'statement_balance', amountMinor: 31_216, dueDate: '2026-12-25' });
    expect(paymentRequired(p)).toBe(false);
    expect(payInFull(p)).toBe(true);
    expect(paymentListed(p)).toBe(true);
    expect(payInFullNote(card)).toBe('Pay in full to avoid interest');
  });

  it('Home lists it before month end without holding any of it back', () => {
    const { input } = visa();
    const r = safeToSpend(input);
    const c = r.commitments.find((x) => x.label.startsWith('Visa'));
    expect(c).toMatchObject({ label: 'Visa (rest of statement)', amountMinor: 31_216, date: '2026-12-25', optional: true, note: 'Pay in full to avoid interest' });
    expect(c?.afterPayday).toBeUndefined();
    expect(r.lines.find((l) => l.key === 'payments')).toBeUndefined();
    expect(r.restOfMonthMinor).toBe(196_500);
  });

  it('a pending payment toward it shrinks what is listed', () => {
    const { b, chk, card, input } = visa();
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 10_000, date: TODAY, status: 'pending' });
    const c = safeToSpend(input).commitments.find((x) => x.label.startsWith('Visa'));
    expect(c?.amountMinor).toBe(21_216);
  });

  it('Plan lists it but leaves it out of the balance line', () => {
    const { input } = visa();
    const f = cashForecast(input);
    const e = f.events.find((x) => x.label.startsWith('Visa'));
    expect(e).toMatchObject({ amountMinor: -31_216, optional: true, note: 'Pay in full to avoid interest' });
    const without = cashForecast({ ...input, state: { ...input.state, statements: [] } });
    expect(f.points).toEqual(without.points);
  });

  it('is gone once paid in full, and says "Rest of statement" at 0%', () => {
    const { b, chk, card, input } = visa(0);
    expect(payInFullNote(card)).toBe('Rest of statement');
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 31_216, date: TODAY });
    expect(upcomingPayments(b.state, TODAY, 5).filter(paymentListed)).toEqual([]);
    expect(safeToSpend(input).commitments.some((x) => x.label.startsWith('Visa'))).toBe(false);
  });
});
