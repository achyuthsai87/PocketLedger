import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { billMatches, billSuggestions, suggestionKey } from '@/domain/billQuestions';
import type { RecurringRule } from '@/domain/types';

const TODAY = '2026-12-10';
let n = 0;
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: `r${++n}`, name: 'Rent', kind: 'expense', amountMinor: 120_000, categoryId: 'sys-housing', frequency: 'monthly', startDate: '2026-12-15', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});
function setup() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 500_000);
  const sav = b.account('Savings', 'savings', 0);
  return { b, chk, sav };
}

describe('asking whether a recorded payment is a bill', () => {
  it('asks about a pending payment near the due date on the same account and category', () => {
    const { b, chk } = setup();
    const rent = rule({ accountId: chk.id });
    const paid = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 118_000, date: '2026-12-13', categoryId: 'sys-housing', status: 'pending' });
    const m = billMatches(b.state, [rent], TODAY);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ date: '2026-12-15', amountMinor: 118_000 });
    expect(m[0]!.entry.id).toBe(paid.id);
  });

  it('asks about an overdue bill already paid by hand too', () => {
    const { b, chk } = setup();
    const rent = rule({ accountId: chk.id, startDate: '2026-12-01' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-12-02', categoryId: 'sys-housing' });
    expect(billMatches(b.state, [rent], TODAY)).toHaveLength(1);
  });

  it('does not ask about another category, account, a far date or a very different amount', () => {
    const { b, chk, sav } = setup();
    const rent = rule({ accountId: chk.id });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-12-14', categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: sav.id, amountMinor: 120_000, date: '2026-12-14', categoryId: 'sys-housing' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-12-25', categoryId: 'sys-housing', status: 'pending' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 5_000, date: '2026-12-14', categoryId: 'sys-housing', status: 'pending' });
    expect(billMatches(b.state, [rent], TODAY)).toEqual([]);
  });

  it('stops asking once answered either way', () => {
    const { b, chk } = setup();
    const paid = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-12-15', categoryId: 'sys-housing', status: 'pending' });
    expect(billMatches(b.state, [rule({ accountId: chk.id, notMatched: [paid.id] })], TODAY)).toEqual([]);
    expect(billMatches(b.state, [rule({ accountId: chk.id, handled: [{ date: '2026-12-15', outcome: 'posted', entryId: paid.id }] })], TODAY)).toEqual([]);
    // Linked to another bill: not offered to this one.
    const other = rule({ accountId: chk.id, name: 'Storage', startDate: '2026-11-15', handled: [{ date: '2026-11-15', outcome: 'posted', entryId: paid.id }] });
    expect(billMatches(b.state, [rule({ accountId: chk.id }), other], TODAY).map((m) => m.rule.name)).not.toContain('Rent');
  });

  it('pairs each payment with one due date, the closest first', () => {
    const { b, chk } = setup();
    const rent = rule({ accountId: chk.id });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-12-12', categoryId: 'sys-housing', status: 'pending' });
    const close = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 120_000, date: '2026-12-15', categoryId: 'sys-housing', status: 'pending' });
    const m = billMatches(b.state, [rent], TODAY);
    expect(m).toHaveLength(1);
    expect(m[0]!.entry.id).toBe(close.id);
  });
});

describe('suggesting a bill paid by hand', () => {
  const power = (b: Book, accountId: string, dates: string[], amounts = [9_000, 9_900, 9_500, 9_000]) =>
    dates.map((date, i) => b.entry({ type: 'expense', accountId, amountMinor: amounts[i]!, date, categoryId: 'sys-utilities', merchant: 'City Power' }));

  it('suggests three monthly charges in a row, even when the amount varies', () => {
    const { b, chk } = setup();
    const charges = power(b, chk.id, ['2026-09-05', '2026-10-06', '2026-11-05']);
    const s = billSuggestions(b.state, [], TODAY);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ name: 'City Power', accountId: chk.id, categoryId: 'sys-utilities', amountMinor: 9_500 });
    expect(s[0]!.charges.map((c) => c.id)).toEqual(charges.map((c) => c.id));
  });

  it.each([
    ['sys-groceries', 'Corner Market'],
    ['sys-dining', 'Noodle Bar'],
  ])('skips %s even at a fixed monthly price', (categoryId, merchant) => {
    const { b, chk } = setup();
    for (const date of ['2026-09-05', '2026-10-05', '2026-11-05']) {
      b.entry({ type: 'expense', accountId: chk.id, categoryId, merchant, date, amountMinor: 2_500 });
    }
    expect(billSuggestions(b.state, [], TODAY)).toEqual([]);
  });

  it.each([
    [9_000, 9_500, 9_901], // one cent beyond 10% despite small consecutive changes
    [8_000, 11_000, 9_500], // previously accepted as a variable bill
  ])('rejects a wide monthly range of %i, %i and %i', (...amounts) => {
    const { b, chk } = setup();
    power(b, chk.id, ['2026-09-05', '2026-10-06', '2026-11-05'], amounts);
    expect(billSuggestions(b.state, [], TODAY)).toEqual([]);
  });

  it('does not suggest two months, two charges in a month, or a run that ended long ago', () => {
    const { b, chk } = setup();
    power(b, chk.id, ['2026-10-05', '2026-11-05']);
    expect(billSuggestions(b.state, [], TODAY)).toEqual([]);
    power(b, chk.id, ['2026-09-05', '2026-11-20']);
    expect(billSuggestions(b.state, [], TODAY)).toEqual([]);
    const c = setup();
    power(c.b, c.chk.id, ['2026-06-05', '2026-07-05', '2026-08-05']);
    expect(billSuggestions(c.b.state, [], TODAY)).toEqual([]);
  });

  it('leaves out payees you said aren’t bills, that already have a bill, or whose charges are linked', () => {
    const { b, chk } = setup();
    const charges = power(b, chk.id, ['2026-09-05', '2026-10-06', '2026-11-05']);
    expect(billSuggestions(b.state, [], TODAY, [suggestionKey(chk.id, 'sys-utilities', ' city  POWER ')])).toEqual([]);
    expect(billSuggestions(b.state, [rule({ accountId: chk.id, name: 'City Power', categoryId: 'sys-utilities' })], TODAY)).toEqual([]);
    const linked = rule({ accountId: chk.id, name: 'Electric', categoryId: 'sys-utilities', startDate: '2026-11-05', handled: [{ date: '2026-11-05', outcome: 'posted', entryId: charges[2]!.id }] });
    expect(billSuggestions(b.state, [linked], TODAY)).toEqual([]);
  });
});

describe('one-off purchases', () => {
  it('never calls a bill, or a payment that looks like one, a one-off purchase', async () => {
    const { spendingInsights } = await import('@/domain/spendingInsights');
    const { billLikeIds } = await import('@/domain/billQuestions');
    const { DEFAULT_PERIOD_PREFS } = await import('@/domain/dates');
    const { b, chk } = setup();
    let rent = '';
    for (const date of ['2026-10-01', '2026-11-01', '2026-12-01']) rent = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 95_000, date, categoryId: 'sys-housing', merchant: 'Example Apartments' }).id;
    for (const [date, amt] of [['2026-12-03', 3_000], ['2026-12-05', 2_000], ['2026-12-07', 1_500]] as const) b.entry({ type: 'expense', accountId: chk.id, amountMinor: amt, date, categoryId: 'sys-dining' });
    const big = (ids?: Set<string>) => spendingInsights(b.state, [], TODAY, 'USD', DEFAULT_PERIOD_PREFS, ids).insights.filter((i) => i.kind === 'large_expense');
    expect(big()[0]?.entryId).toBe(rent);
    expect(big(billLikeIds([], billSuggestions(b.state, [], TODAY)))).toEqual([]);
  });
});
