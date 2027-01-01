/**
 * Reference scenario, worked out by hand (cents). Today Dec 10, paid on the 15th.
 *   Checking 3,000.00 + wallet 100.00                       = 3,100.00 spendable
 *   − pending groceries 40.00
 *   − card minimum 50.00 (statement 200.00, due Dec 14)
 *   − rent 1,000.00 (Dec 12)
 *   − a recorded future payment 15.00 (Dec 13)
 *   = 1,995.00 until payday, over 5 days = 399.00 a day. Salary on the 15th isn't counted.
 */
import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { safeToSpend, type SafeToSpendInput } from '@/domain/safeToSpend';
import type { RecurringRule } from '@/domain/types';

const TODAY = '2026-12-10';
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: 'r-' + (o.name ?? 'x'), name: 'Rent', kind: 'expense', amountMinor: 100_000, frequency: 'monthly', startDate: '2026-12-12', categoryId: 'sys-housing', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});

function scenario() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 300_000);
  const wallet = b.account('Wallet', 'cash', 10_000);
  const card = b.account('Card', 'credit_card', -20_000);
  const st = b.statement({ accountId: card.id, statementDate: '2026-11-25', dueDate: '2026-12-14', statementBalanceMinor: 20_000, minimumPaymentMinor: 5_000 });
  b.entry({ type: 'expense', accountId: chk.id, amountMinor: 4_000, date: '2026-12-09', categoryId: 'sys-groceries', status: 'pending' });
  b.entry({ type: 'expense', accountId: chk.id, amountMinor: 1_500, date: '2026-12-13', categoryId: 'sys-subscriptions' });
  const recurring = [rule({ accountId: chk.id }), rule({ accountId: chk.id, name: 'Salary', kind: 'income', amountMinor: 400_000, startDate: '2026-12-15', categoryId: 'sys-salary' })];
  const input: SafeToSpendInput = { state: b.state, recurring, budgets: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, payday: { frequency: 'monthly', days: [15], weekend: 'same' } };
  return { b, chk, wallet, card, st, input };
}
const line = (r: ReturnType<typeof safeToSpend>, key: string) => r.lines.find((l) => l.key === key)?.amountMinor ?? 0;

describe('Safe to spend reference scenario', () => {
  it('holds back exactly the pending charge, the card minimum, rent and the scheduled payment', () => {
    const r = safeToSpend(scenario().input);
    expect(r.spendableMinor).toBe(310_000);
    expect({ pending: line(r, 'pending'), payments: line(r, 'payments'), bills: line(r, 'bills'), future: line(r, 'future') })
      .toEqual({ pending: 4_000, payments: 5_000, bills: 100_000, future: 1_500 });
    expect(r.restOfMonthMinor).toBe(199_500);
    expect(r.payday).toBe('2026-12-15');
    expect(r.daysLeft).toBe(5);
    expect(r.perDayMinor).toBe(39_900);
    expect(r.status).toBe('ok');
    expect(r.limitations.some((l) => l.includes('minimum is held back'))).toBe(true);
  });

  it('a pending 20.00 card payment comes off the minimum instead of being held twice', () => {
    const { b, chk, card, input } = scenario();
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 2_000, date: TODAY, status: 'pending' });
    const r = safeToSpend(input);
    expect(line(r, 'pending')).toBe(6_000);
    expect(line(r, 'payments')).toBe(3_000);
    expect(r.restOfMonthMinor).toBe(199_500);
  });

  it('rent already paid by hand early is held back until answered, then once', () => {
    const { b, chk, input } = scenario();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 100_000, date: '2026-12-10', categoryId: 'sys-housing', merchant: 'Landlord' });
    const asked = safeToSpend(input);
    // Checking fell by 1,000.00 and rent is still held: cautious until you say it's the same payment.
    expect(asked.restOfMonthMinor).toBe(99_500);
    expect(asked.limitations.some((l) => l.includes('may already be recorded'))).toBe(true);
    const rent = input.recurring[0]!;
    const answered = safeToSpend({ ...input, recurring: [{ ...rent, handled: [{ date: '2026-12-12', outcome: 'posted', entryId: b.state.entries.at(-1)!.id }] }, input.recurring[1]!] });
    expect(answered.restOfMonthMinor).toBe(199_500);
  });

  it('a payment with no known amount isn’t silently treated as zero', () => {
    const { b, input } = scenario();
    b.account('Store card', 'credit_card', -30_000, { debt: { paymentDueDay: 14 } });
    const r = safeToSpend(input);
    expect(r.commitments.some((c) => c.label.startsWith('Store card') && c.amountMinor === null)).toBe(true);
    expect(r.limitations.some((l) => l.includes('no amount is known'))).toBe(true);
  });

  it('short when commitments exceed cash: 3,100.00 against 3,200.00 more rent', () => {
    const { chk, input } = scenario();
    const r = safeToSpend({ ...input, recurring: [...input.recurring, rule({ accountId: chk.id, name: 'Tuition', amountMinor: 320_000, startDate: '2026-12-14' })] });
    expect(r.status).toBe('short');
    expect(r.shortfallMinor).toBe(320_000 - 199_500);
  });
});

describe('pending holds across the payday cutoff', () => {
  it.each(['checking', 'card'] as const)('reserves a pending %s charge now even if dated after payday', source => {
    const { b, chk, card, input } = scenario();
    const charge = b.entry({ type: 'expense', accountId: source === 'checking' ? chk.id : card.id,
      amountMinor: 2_500, date: '2026-12-16', categoryId: 'sys-groceries', status: 'pending' });
    expect(safeToSpend(input).restOfMonthMinor).toBe(197_000);
    charge.status = 'posted';
    expect(safeToSpend(input).restOfMonthMinor).toBe(199_500);
  });

  it('reserves a linked payment once and keeps a pending card charge separate', () => {
    const { b, chk, card, st, input } = scenario();
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, statementId: st.id,
      amountMinor: 2_000, date: TODAY, status: 'pending' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 2_500,
      date: '2026-12-16', categoryId: 'sys-groceries', status: 'pending' });
    const result = safeToSpend(input);
    expect(line(result, 'pending')).toBe(6_000);
    expect(line(result, 'payments')).toBe(3_000);
    expect(line(result, 'cards')).toBe(2_500);
    expect(result.restOfMonthMinor).toBe(197_000);
  });
});
