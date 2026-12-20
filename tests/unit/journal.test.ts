import { describe, expect, it } from 'vitest';
import { Book, readable } from '../helpers';
import { v1Balances, v1Fixture } from '../fixtures/v1';
import { customPeriod, periodContaining } from '@/domain/dates';
import { migrateV1 } from '@/domain/legacy/migrate';
import { assertBalanced, balanceProblem, checkBooks, entryAmount, linesByEntry, transferParts, UnbalancedEntryError } from '@/domain/journal';
import { balancesByAccount, totalsByCurrency } from '@/domain/ledger';
import { periodSummary } from '@/domain/reports';
import { statementProgress } from '@/domain/debt';
import { checkLedgerIntegrity, ValidationError, type EntryDraft, type TransferDraft } from '@/domain/validation';
import type { Account } from '@/domain/types';

const DEC = periodContaining('month', '2026-12-15');

describe('double-entry recording', () => {
  it('records each kind of transaction as balanced debits and credits', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const card = b.account('Visa', 'credit_card', 0);
    const loan = b.account('Car loan', 'auto_loan', -300_000);
    const lines = (id: string) => readable(b.lines(id));

    // Opening balance: Checking (asset) against Opening balances (equity).
    const opening = b.state.entries.find((e) => e.kind === 'opening' && b.lines(e.id).some((l) => l.ledgerId === chk.id))!;
    expect(lines(opening.id)).toEqual([[chk.id, 100_000], ['eq-opening', -100_000]]);
    // Income: debit Checking, credit Salary.
    expect(lines(b.entry({ type: 'income', accountId: chk.id, amountMinor: 200_000, date: '2026-12-01', categoryId: 'sys-salary' }).id))
      .toEqual([[chk.id, 200_000], ['sys-salary', -200_000]]);
    // $80 card purchase: debit Groceries, credit the card (more owed).
    const buy = b.entry({ type: 'expense', accountId: card.id, amountMinor: 8_000, date: '2026-12-04', categoryId: 'sys-groceries' });
    expect(lines(buy.id)).toEqual([['sys-groceries', 8_000], [card.id, -8_000]]);
    // Refund to the card: debit the card (less owed), credit Groceries. Never income.
    expect(lines(b.entry({ type: 'refund', accountId: card.id, amountMinor: 3_000, date: '2026-12-05', categoryId: 'sys-groceries', refundOfId: buy.id }).id))
      .toEqual([[card.id, 3_000], ['sys-groceries', -3_000]]);
    // $200 card payment: debit the card, credit Checking. No category line, so no second expense.
    expect(lines(b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 20_000, date: '2026-12-20' }).id))
      .toEqual([[card.id, 20_000], [chk.id, -20_000]]);
    // Loan payment with interest: principal reduces the loan, interest is an expense.
    expect(lines(b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 12_000, interestMinor: 3_000, date: '2026-12-01' }).id))
      .toEqual([[loan.id, 12_000], ['sys-interest', 3_000], [chk.id, -15_000]]);
    // Split purchase: one debit per category, one credit to the account.
    expect(lines(b.entry({ type: 'expense', accountId: chk.id, amountMinor: 6_000, date: '2026-12-02', splits: [{ categoryId: 'sys-groceries', amountMinor: 4_000 }, { categoryId: 'sys-household', amountMinor: 2_000 }] }).id))
      .toEqual([['sys-groceries', 4_000], ['sys-household', 2_000], [chk.id, -6_000]]);
    // Adjustment: the account against Balance adjustments (equity).
    expect(lines(b.entry({ type: 'adjustment', accountId: chk.id, amountMinor: 1_234, date: '2026-12-10', direction: 'out' }).id))
      .toEqual([['eq-adjustments', 1_234], [chk.id, -1_234]]);

    for (const e of b.state.entries) expect(balanceProblem(b.lines(e.id))).toBeNull();
    expect(checkBooks(b.state).ok).toBe(true);
  });

  it('refuses to write an entry whose debits and credits differ', () => {
    const line = (amountMinor: number, currencyCode = 'USD') => ({ amountMinor, currencyCode });
    expect(() => assertBalanced([line(100), line(-99)])).toThrow(UnbalancedEntryError);
    expect(() => assertBalanced([line(100)])).toThrow(/at least two lines/);
    expect(() => assertBalanced([line(100), line(0), line(-100)])).toThrow(/non-zero/);
    expect(() => assertBalanced([line(0.5), line(-0.5)])).toThrow(/whole/);
    // Two currencies never offset each other.
    expect(() => assertBalanced([line(100, 'USD'), line(-100, 'EUR')])).toThrow(/balance in (USD|EUR)/);
    expect(() => assertBalanced([line(100), line(-60), line(-40)])).not.toThrow();
  });

  it('the books prove the accounting equation: net worth = opening + income − spending + adjustments', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 150_000);
    const sav = b.account('Savings', 'savings', 50_000);
    const card = b.account('Visa', 'credit_card', -20_000);
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 200_000, date: '2026-12-01', categoryId: 'sys-salary' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 5_000, date: '2026-12-04', categoryId: 'sys-dining' });
    b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 30_000, feeMinor: 250, date: '2026-12-03' });
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 20_000, date: '2026-12-20' });
    b.entry({ type: 'adjustment', accountId: sav.id, amountMinor: 75, date: '2026-12-21', direction: 'in' });
    const [usd] = checkBooks(b.state).currencies;
    expect(usd).toMatchObject({ currency: 'USD', openingMinor: 180_000, incomeMinor: 200_000, spendingMinor: 5_250, adjustmentsMinor: 75, exchangeMinor: 0, equationHolds: true });
    expect(usd!.netWorthMinor).toBe(totalsByCurrency(b.state).get('USD')!.netWorth);
    expect(usd!.netWorthMinor).toBe(180_000 + 200_000 - 5_250 + 75);
    expect(usd!.debitsMinor).toBe(usd!.creditsMinor);
  });
});

/* A deterministic pseudo-random generator so failures can be replayed. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('randomised ledgers (500 operations × 20 seeds)', () => {
  it('every entry balances, the books balance, and balances match an independent replay', () => {
    const seen = { income: 0, expense: 0, split: 0, refund: 0, adjustment: 0, transfer: 0, crossCurrency: 0, fee: 0, interest: 0, pending: 0, deleted: 0, refused: 0 };
    for (let seed = 1; seed <= 20; seed++) {
      const r = rng(seed);
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
      const amount = () => 1 + Math.floor(r() * 500_000);
      const b = new Book();
      const accounts: Account[] = [
        b.account('Checking', 'checking', 250_000),
        b.account('Savings', 'savings', 0),
        b.account('Visa', 'credit_card', -40_000),
        b.account('Loan', 'personal_loan', -900_000),
        b.account('Euro', 'savings', 10_000, { currencyCode: 'EUR' }),
        b.account('Yen cash', 'cash', 5_000, { currencyCode: 'JPY' }),
      ];
      const expected = new Map(accounts.map((a) => [a.id, b.state.postings.filter((p) => p.ledgerId === a.id).reduce((s, p) => s + p.amountMinor, 0)]));
      const move = (id: string, v: number) => expected.set(id, (expected.get(id) ?? 0) + v);
      const expenses: { id: string; accountId: string; category: string }[] = [];
      const spendCats = ['sys-groceries', 'sys-dining', 'sys-shopping', 'sys-travel'];
      for (let i = 0; i < 500; i++) {
        const date = `2026-12-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`;
        const pending = r() < 0.1;
        const status = pending ? 'pending' as const : 'posted' as const;
        const acc = pick(accounts);
        const amt = amount();
        try {
          const op = r();
          if (op < 0.2) {
            const d: EntryDraft = { type: 'income', accountId: acc.id, amountMinor: amt, date, status, categoryId: pick(['sys-salary', 'sys-tips', 'sys-freelance']) };
            b.entry(d);
            seen.income += 1;
            if (!pending) move(acc.id, amt);
          } else if (op < 0.5) {
            const split = r() < 0.3;
            const first = 1 + Math.floor(r() * (amt - 1 || 1));
            const d: EntryDraft = split && amt > 1
              ? { type: 'expense', accountId: acc.id, amountMinor: amt, date, status, splits: [{ categoryId: 'sys-groceries', amountMinor: first }, { categoryId: 'sys-household', amountMinor: amt - first }] }
              : { type: 'expense', accountId: acc.id, amountMinor: amt, date, status, categoryId: pick(spendCats) };
            const e = b.entry(d);
            seen.expense += 1;
            if (split) seen.split += 1;
            if (!pending) move(acc.id, -amt);
            if (!split) expenses.push({ id: e.id, accountId: acc.id, category: d.categoryId as string });
          } else if (op < 0.6 && expenses.length) {
            const orig = pick(expenses);
            const e = b.state.entries.find((x) => x.id === orig.id)!;
            b.entry({ type: 'refund', accountId: orig.accountId, amountMinor: 1 + Math.floor(r() * 5_000), date: e.date > date ? e.date : date, status, categoryId: orig.category, refundOfId: orig.id });
            const refundLine = b.lines(b.state.entries.at(-1)!.id).find((l) => l.ledgerKind === 'account')!;
            seen.refund += 1;
            if (!pending) move(orig.accountId, refundLine.amountMinor);
          } else if (op < 0.65) {
            const dir = r() < 0.5 ? 'in' as const : 'out' as const;
            b.entry({ type: 'adjustment', accountId: acc.id, amountMinor: amt, date, direction: dir });
            seen.adjustment += 1;
            move(acc.id, dir === 'in' ? amt : -amt);
          } else {
            const to = pick(accounts.filter((a) => a.id !== acc.id));
            const cross = to.currencyCode !== acc.currencyCode;
            const liability = to.accountType === 'credit_card' || to.accountType === 'personal_loan';
            const d: TransferDraft = {
              fromAccountId: acc.id, toAccountId: to.id, amountMinor: amt, toAmountMinor: cross ? amount() : null, date, status,
              feeMinor: r() < 0.3 ? 1 + Math.floor(r() * 999) : null, interestMinor: liability && r() < 0.5 ? 1 + Math.floor(r() * 9_999) : null,
            };
            b.transfer(d);
            seen.transfer += 1;
            if (cross) seen.crossCurrency += 1;
            if (d.feeMinor) seen.fee += 1;
            if (d.interestMinor) seen.interest += 1;
            if (!pending) {
              move(acc.id, -(amt + (d.feeMinor ?? 0) + (d.interestMinor ?? 0)));
              move(to.id, cross ? (d.toAmountMinor as number) : amt);
            }
          }
          if (pending) seen.pending += 1;
        } catch (e) {
          if (!(e instanceof ValidationError)) throw e; // only business-rule refusals are acceptable
          seen.refused += 1;
        }
        // Occasionally delete something that is not an opening balance or a refunded purchase.
        if (r() < 0.05) {
          const victims = b.state.entries.filter((e) => !e.deletedAt && e.kind !== 'opening' && e.kind !== 'expense');
          const v = victims.length ? pick(victims) : null;
          if (v) {
            seen.deleted += 1;
            v.deletedAt = '2026-12-31T00:00:00.000Z';
            if (v.status === 'posted') for (const l of b.lines(v.id)) if (l.ledgerKind === 'account') move(l.ledgerId, -l.amountMinor);
          }
        }
      }

      const lines = linesByEntry(b.state.postings);
      for (const e of b.state.entries) expect(balanceProblem(lines.get(e.id) ?? []), `seed ${seed} entry ${e.id}`).toBeNull();
      const books = checkBooks(b.state);
      expect(books.ok, `seed ${seed}`).toBe(true);
      const balances = balancesByAccount(b.state);
      for (const a of accounts) expect(balances.get(a.id), `seed ${seed} ${a.name}`).toBe(expected.get(a.id));
      expect(checkLedgerIntegrity(b.state), `seed ${seed}`).toEqual([]);
      // Reports read the same category lines the books do.
      const all = customPeriod('2026-01-01', '2026-12-31');
      for (const c of books.currencies) {
        const s = periodSummary(b.state, all, c.currency);
        expect(s.income).toBe(c.incomeMinor);
        expect(s.spending).toBe(c.spendingMinor);
        expect(c.netWorthMinor).toBe(totalsByCurrency(b.state).get(c.currency)?.netWorth ?? 0);
      }
    }
    // The run must actually exercise every kind of record, not just refusals.
    for (const [k, n] of Object.entries(seen)) expect(n, k).toBeGreaterThan(k === 'refused' ? -1 : 50);
    expect(seen.refused).toBeLessThan(seen.income + seen.expense + seen.transfer);
  });
});

describe('ledger integrity check (backup import)', () => {
  const setup = () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 10_000);
    const e = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 2_500, date: '2026-12-05', categoryId: 'sys-dining' });
    return { b, chk, e };
  };

  it('accepts a correct ledger', () => {
    expect(checkLedgerIntegrity(setup().b.state)).toEqual([]);
  });

  it('catches an entry that does not balance', () => {
    const { b, e } = setup();
    b.lines(e.id).find((l) => l.ledgerKind === 'category')!.amountMinor = 2_400;
    expect(checkLedgerIntegrity(b.state)).toEqual([expect.stringMatching(/don’t balance in USD/)]);
  });

  it('catches a balanced entry with the wrong shape, an orphan line and an unknown category', () => {
    const { b, chk, e } = setup();
    // An "expense" that credits a spending category is really a refund in disguise: refuse it.
    for (const l of b.lines(e.id)) l.amountMinor = -l.amountMinor;
    b.state.postings.push({ id: 'x1', entryId: 'missing', ledgerKind: 'account', ledgerId: chk.id, amountMinor: 1, currencyCode: 'USD' });
    const tips = b.entry({ type: 'income', accountId: chk.id, amountMinor: 500, date: '2026-12-06', categoryId: 'sys-tips' });
    b.lines(tips.id).find((l) => l.ledgerKind === 'category')!.ledgerId = 'nope';
    const problems = checkLedgerIntegrity(b.state).join('\n');
    expect(problems).toMatch(new RegExp(`entry ${e.id}: a purchase must move money from one account into spending categories`));
    expect(problems).toMatch(/line x1: its entry is missing/);
    expect(problems).toMatch(/category not found/);
  });
});

describe('upgrade from schema v1 (single-entry) to v2 (double-entry)', () => {
  const v1 = v1Fixture();
  const v2 = migrateV1(v1, { newId: (() => { let i = 0; return () => `n${++i}`; })() });

  it('keeps every account balance exactly', () => {
    const before = v1Balances(v1);
    const after = balancesByAccount(v2);
    for (const a of v1.accounts) expect(after.get(a.id), a.id).toBe(before.get(a.id));
    expect(after.get('chk')).toBe(216_689);
    expect(after.get('card')).toBe(-8_000);
    expect(after.get('eur')).toBe(9_200);
  });

  it('keeps every report figure exactly', () => {
    expect(periodSummary(v2, DEC, 'USD')).toMatchObject({
      income: 200_000, grossSpending: 21_300, refunds: 4_000, spending: 17_300, netCashFlow: 182_700,
      interest: 3_000, fees: 300, debtRepayments: 32_000, movedToSavings: 30_000,
    });
  });

  it('produces a ledger that passes every integrity and balance check', () => {
    expect(checkLedgerIntegrity(v2)).toEqual([]);
    expect(checkBooks(v2).ok).toBe(true);
    expect(v2.accounts.every((a) => !('openingBalanceMinor' in a))).toBe(true);
  });

  it('keeps ids and links, and turns linked legs into one entry', () => {
    const kinds = Object.fromEntries(v2.entries.map((e) => [e.id, e.kind]));
    expect(kinds).toMatchObject({ inc: 'income', exp: 'expense', buy: 'expense', ref: 'refund', adj: 'adjustment', g1: 'transfer', g2: 'transfer', g3: 'transfer', g4: 'transfer', g5: 'transfer' });
    expect(v2.entries.find((e) => e.id === 'ref')!.refundOfId).toBe('buy');
    expect(v2.entries.find((e) => e.id === 'g4')!.statementId).toBe('st1');
    expect(statementProgress(v2.statements[0]!, v2, '2026-12-21', 5)).toMatchObject({ paidMinor: 20_000, status: 'paid' });
    const lines = linesByEntry(v2.postings);
    expect(readable(lines.get('g1')!)).toEqual([['sav', 30_000], ['sys-fees', 300], ['chk', -30_300]]);
    expect(readable(lines.get('exp')!)).toEqual([['sys-groceries', 4_000], ['sys-household', 2_000], ['chk', -6_000]]);
    expect(lines.get('exp')!.find((l) => l.ledgerId === 'sys-groceries')!.memo).toBe('food');
  });

  it('keeps deleted and pending records as they were', () => {
    const g5 = v2.entries.find((e) => e.id === 'g5')!;
    expect(g5.deletedAt).toBe('2026-12-08T10:00:00.000Z');
    // The fee removed by an earlier edit stays removed.
    expect(readable(linesByEntry(v2.postings).get('g5')!)).toEqual([['sav', 5_000], ['chk', -5_000]]);
    expect(v2.entries.find((e) => e.id === 'del')!.deletedAt).toBeTruthy();
    expect(v2.entries.find((e) => e.id === 'pend')!.status).toBe('pending');
  });

  it('turns a damaged transfer into an adjustment for the same amount instead of losing it', () => {
    const g6 = v2.entries.find((e) => e.id === 'g6s')!;
    expect(g6.kind).toBe('adjustment');
    expect(g6.notes).toMatch(/Converted/);
    expect(readable(linesByEntry(v2.postings).get('g6s')!)).toEqual([['eq-adjustments', 777], ['chk', -777]]);
  });

  it('does not touch the original data it was given', () => {
    expect(v1).toEqual(v1Fixture());
  });
});

describe('transferParts names both amounts of a debt payment', () => {
  it('paid is what left the source; principal is paid less interest and fees', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const loan = b.account('Car loan', 'auto_loan', -1_000_000);
    const e = b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 23_670, interestMinor: 4_830, feeMinor: 100, date: '2026-12-15' });
    const lines = linesByEntry(b.state.postings).get(e.id)!;
    expect(transferParts(lines)).toMatchObject({ paidMinor: 28_600, principalMinor: 23_670, toAmountMinor: 23_670, interestMinor: 4_830, feeMinor: 100 });
    expect(entryAmount(e, lines)).toBe(28_600);
  });
});
