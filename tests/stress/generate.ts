/**
 * A deterministic, realistic multi-year ledger for stress tests: built through the app's own validation
 * and builders, with a seeded random generator so every run is the same.
 */
import { defaultCategories } from '@/domain/categories';
import { addDays, addMonths, type ISODate } from '@/domain/dates';
import { accountBalance } from '@/domain/ledger';
import { buildEntry, buildOpeningEntry, buildTransfer, makeCtx, validateEntry, validateTransfer, type EntryDraft, type TransferDraft } from '@/domain/validation';
import type { Account, AccountType, LedgerState, Posting } from '@/domain/types';

const NOW = '2027-01-01T00:00:00.000Z';
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const SPEND = ['sys-groceries', 'sys-dining', 'sys-transport', 'sys-shopping', 'sys-household', 'sys-health', 'sys-entertainment', 'sys-personal', 'sys-gifts', 'sys-travel'];

export interface Generated { state: LedgerState; accounts: Record<string, Account>; from: ISODate; to: ISODate; count: number }

/** About `perDay` purchases a day from `from` to `to`, plus pay, rent, card payments, savings, refunds and INR. */
export function generateLedger(opts: { from: ISODate; to: ISODate; perDay: number; seed?: number }): Generated {
  const rand = rng(opts.seed ?? 42);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
  const cents = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo));
  const state: LedgerState = { accounts: [], entries: [], postings: [], categories: defaultCategories(NOW), statements: [] };
  let n = 0;
  const newId = () => `g${++n}`;
  const ctx = { ...makeCtx(state), lines: new Map<string, readonly Posting[]>() };
  const account = (name: string, accountType: AccountType, opening: number, extra: Partial<Account> = {}) => {
    const a: Account = { id: newId(), name, accountType, currencyCode: 'USD', openingDate: opts.from, institutionLabel: null, isArchived: false, sortOrder: state.accounts.length, debt: null, createdAt: NOW, updatedAt: NOW, ...extra };
    state.accounts.push(a);
    ctx.accounts.set(a.id, a);
    if (opening) { const { entry, postings } = buildOpeningEntry(a, opening, { now: NOW, newId }); add(entry, postings); }
    return a;
  };
  const add = (entry: LedgerState['entries'][number], postings: LedgerState['postings']) => {
    state.entries.push(entry); state.postings.push(...postings);
    ctx.entries.set(entry.id, entry); ctx.lines.set(entry.id, postings);
  };
  const entry = (d: EntryDraft) => {
    const e = validateEntry(d, ctx);
    if (Object.keys(e).length) throw new Error(JSON.stringify({ d, e }));
    const built = buildEntry(d, ctx, { now: NOW, newId }); add(built.entry, built.postings); return built.entry;
  };
  const transfer = (d: TransferDraft) => {
    const e = validateTransfer(d, ctx);
    if (Object.keys(e).length) throw new Error(JSON.stringify({ d, e }));
    const built = buildTransfer(d, ctx, { now: NOW, newId }); add(built.entry, built.postings); return built.entry;
  };
  const chk = account('Checking', 'checking', 500_000);
  const sav = account('Savings', 'savings', 1_000_000);
  const cash = account('Wallet', 'cash', 20_000);
  const visa = account('Visa', 'credit_card', 0, { debt: { aprBp: 2_499, minimumPaymentMinor: 2_500, minimumRateBp: 300, paymentDueDay: 20, statementCloseDay: 25 } });
  const amex = account('Amex', 'credit_card', 0, { debt: { aprBp: 2_199, minimumPaymentMinor: 3_500, paymentDueDay: 5, statementCloseDay: 10 } });
  const car = account('Car loan', 'auto_loan', -1_800_000, { debt: { aprBp: 699, minimumPaymentMinor: 40_000, paymentFrequency: 'monthly', nextPaymentDate: opts.from } });
  const inr = account('HDFC', 'checking', 5_000_000, { currencyCode: 'INR' });
  const cards = [visa, amex];
  const recent: { id: string; accountId: string; amount: number; date: ISODate; cat: string }[] = [];

  for (let d = opts.from; d <= opts.to; d = addDays(d, 1)) {
    const day = Number(d.slice(8));
    if (day === 1) entry({ type: 'income', accountId: chk.id, amountMinor: cents(480_000, 520_000), date: d, categoryId: 'sys-salary' });
    if (day === 15) entry({ type: 'income', accountId: chk.id, amountMinor: cents(480_000, 520_000), date: d, categoryId: 'sys-salary' });
    if (day === 2) entry({ type: 'expense', accountId: chk.id, amountMinor: 180_000, date: d, categoryId: 'sys-housing' });
    if (day === 3) transfer({ fromAccountId: chk.id, toAccountId: car.id, amountMinor: 40_000, interestMinor: cents(5_000, 10_000), date: d });
    if (day === 16) transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 50_000, date: d });
    if (day === 7) transfer({ fromAccountId: chk.id, toAccountId: inr.id, amountMinor: 20_000, toAmountMinor: cents(1_640_000, 1_700_000), date: d });
    const k = Math.round(opts.perDay * (0.5 + rand()));
    for (let i = 0; i < k; i++) {
      const from = rand() < 0.6 ? pick(cards) : rand() < 0.8 ? chk : cash;
      const cat = pick(SPEND);
      const amount = cents(300, 12_000);
      const status = d > addDays(opts.to, -3) && rand() < 0.3 ? 'pending' : 'posted';
      const splits = rand() < 0.05 ? [{ categoryId: cat, amountMinor: Math.floor(amount / 2) }, { categoryId: pick(SPEND), amountMinor: amount - Math.floor(amount / 2) }] : undefined;
      const e = entry({ type: 'expense', accountId: from.id, amountMinor: amount, date: d, categoryId: splits ? undefined : cat, splits, merchant: 'Shop ' + Math.floor(rand() * 200), status } as EntryDraft);
      if (status === 'posted' && !splits) recent.push({ id: e.id, accountId: from.id, amount, date: d, cat });
      if (rand() < 0.02) e.deletedAt = NOW;
    }
    if (rand() < 0.1 && recent.length) {
      const r = recent.splice(Math.floor(rand() * recent.length), 1)[0]!;
      if (!state.entries.find((x) => x.id === r.id)?.deletedAt) entry({ type: 'refund', accountId: r.accountId, amountMinor: Math.max(1, Math.round(r.amount * 0.5)), date: d, categoryId: r.cat, refundOfId: r.id });
    }
    if (recent.length > 400) recent.splice(0, 200);
    if (rand() < 0.15) entry({ type: 'expense', accountId: inr.id, amountMinor: cents(10_000, 500_000), date: d, categoryId: pick(SPEND) });
    for (const c of cards) {
      // Statement at the end of its closing day from the books; paid in full most months, the minimum sometimes.
      const close = c.debt!.statementCloseDay!;
      if (day === Math.min(close, 28)) {
        const owed = -(accountBalance(c, state, { asOf: d }) ?? 0);
        if (owed > 0) {
          const st = { id: newId(), accountId: c.id, statementDate: d, dueDate: addMonths(d, 1, c.debt!.paymentDueDay!), statementBalanceMinor: owed, minimumPaymentMinor: Math.min(owed, Math.max(2_500, Math.round(owed * 0.03))), interestChargedMinor: 0, feesChargedMinor: 0, notes: null, createdAt: NOW, updatedAt: NOW };
          state.statements.push(st); ctx.statements.set(st.id, st);
          const payOn = addDays(d, 10);
          if (payOn <= opts.to) transfer({ fromAccountId: chk.id, toAccountId: c.id, amountMinor: rand() < 0.85 ? owed : st.minimumPaymentMinor, date: payOn });
        }
      }
    }
  }
  return { state, accounts: { chk, sav, cash, visa, amex, car, inr }, from: opts.from, to: opts.to, count: state.entries.length };
}
