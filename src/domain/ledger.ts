import { addMinor } from './money';
import type { ISODate } from './dates';
import { entriesById, linesByEntry, transferParts, type Books } from './journal';
import { ACCOUNT_TYPES, type Account, type JournalEntry, type LedgerState } from './types';

/**
 * Balances come straight from the journal: an account's balance is the sum
 * of its lines. Assets come out positive and money owed on a card or loan
 * negative, so net worth is simply the sum of all account balances.
 */


export interface BalanceOptions {
  /** Include entries up to and including this date (default: all). */
  asOf?: ISODate;
  /** Available balance: include pending entries. Default false (cleared). */
  includePending?: boolean;
}

function included(e: JournalEntry | undefined, opts: BalanceOptions): e is JournalEntry {
  if (!e || e.deletedAt || e.status === 'void') return false;
  if (e.status === 'pending' && !opts.includePending) return false;
  if (opts.asOf && e.date > opts.asOf) return false;
  return true;
}

/**
 * Sum of the account's lines. Returns null when asked for a date before the
 * account existed, so history never invents data.
 */
export function accountBalance(account: Account, state: Books, opts: BalanceOptions = {}): number | null {
  if (opts.asOf && opts.asOf < account.openingDate) return null;
  const entries = entriesById(state.entries);
  let sum = 0;
  for (const p of state.postings) {
    if (p.ledgerKind === 'account' && p.ledgerId === account.id && included(entries.get(p.entryId), opts)) sum = addMinor(sum, p.amountMinor);
  }
  return sum;
}

export function balancesByAccount(state: Pick<LedgerState, 'accounts' | 'entries' | 'postings'>, opts: BalanceOptions = {}): Map<string, number | null> {
  const entries = entriesById(state.entries);
  const sums = new Map<string, number>();
  for (const p of state.postings) {
    if (p.ledgerKind !== 'account' || !included(entries.get(p.entryId), opts)) continue;
    sums.set(p.ledgerId, addMinor((sums.get(p.ledgerId) ?? 0), p.amountMinor));
  }
  const out = new Map<string, number | null>();
  for (const a of state.accounts) out.set(a.id, opts.asOf && opts.asOf < a.openingDate ? null : sums.get(a.id) ?? 0);
  return out;
}

/** Provider snapshot. Accumulate in posting order so overflow checks match individual queries. */
export function ledgerSummary(state: LedgerState, asOf: ISODate) {
  const balances = new Map<string, number | null>();
  for (const a of state.accounts) balances.set(a.id, asOf < a.openingDate ? null : 0);
  const available = new Map(balances);
  const entries = entriesById(state.entries);
  const opts = { asOf, includePending: true };
  for (const p of state.postings) {
    if (p.ledgerKind !== 'account') continue;
    const entry = entries.get(p.entryId);
    const current = available.get(p.ledgerId);
    if (current == null || !included(entry, opts)) continue;
    available.set(p.ledgerId, addMinor(current, p.amountMinor));
    if (entry.status !== 'pending') balances.set(p.ledgerId, addMinor(balances.get(p.ledgerId)!, p.amountMinor));
  }
  return { balances, available, totals: totalsFromBalances(state.accounts, balances) };
}

export interface BalanceBreakdown {
  opening: number;
  income: number;
  spending: number;
  refunds: number;
  transfersIn: number;
  transfersOut: number;
  adjustments: number;
  pending: number;
  balance: number;
}

/** How a balance is built, line by line, so every total can be traced. */
export function balanceBreakdown(account: Account, state: Books, opts: BalanceOptions = {}): BalanceBreakdown {
  const b: BalanceBreakdown = { opening: 0, income: 0, spending: 0, refunds: 0, transfersIn: 0, transfersOut: 0, adjustments: 0, pending: 0, balance: 0 };
  const lines = linesByEntry(state.postings);
  for (const e of state.entries) {
    const ls = lines.get(e.id);
    if (!ls) continue;
    let effect = 0;
    let touches = false;
    for (const l of ls) {
      if (l.ledgerKind === 'account' && l.ledgerId === account.id) {
        effect = addMinor(effect, l.amountMinor);
        touches = true;
      }
    }
    if (!touches) continue;
    if (e.status === 'pending' && included(e, { ...opts, includePending: true })) b.pending = addMinor(b.pending, effect);
    if (!included(e, opts)) continue;
    b.balance = addMinor(b.balance, effect);
    switch (e.kind) {
      case 'opening': b.opening = addMinor(b.opening, effect); break;
      case 'income': b.income = addMinor(b.income, effect); break;
      case 'expense': b.spending = addMinor(b.spending, effect); break;
      case 'refund': b.refunds = addMinor(b.refunds, effect); break;
      case 'adjustment': b.adjustments = addMinor(b.adjustments, effect); break;
      case 'transfer': {
        if (effect >= 0) {
          b.transfersIn = addMinor(b.transfersIn, effect);
        } else {
          // A fee or interest paid with the transfer is spending, not a transfer.
          const t = transferParts(ls);
          const charges = t && t.source.ledgerId === account.id ? addMinor(t.feeMinor, t.interestMinor) : 0;
          b.transfersOut = addMinor(b.transfersOut, addMinor(effect, charges));
          b.spending = addMinor(b.spending, -charges);
        }
        break;
      }
    }
  }
  return b;
}

/** What is owed on a liability, as a positive number (negative = in credit). */
function owedFromBalance(balance: number): number {
  return -balance;
}

export interface Totals {
  currency: string;
  cash: number;
  investments: number;
  otherAssets: number;
  assets: number;
  creditCardDebt: number;
  loanDebt: number;
  otherDebt: number;
  liabilities: number;
  netWorth: number;
  /** Accounts open on the as-of date; a later-opened account is not counted. */
  accountCount: number;
  /** Of those, the cards, loans and other debts. */
  debtAccountCount: number;
}

function emptyTotals(currency: string): Totals {
  return { currency, cash: 0, investments: 0, otherAssets: 0, assets: 0, creditCardDebt: 0, loanDebt: 0, otherDebt: 0, liabilities: 0, netWorth: 0, accountCount: 0, debtAccountCount: 0 };
}

/**
 * Assets, liabilities and net worth per currency. Amounts in different
 * currencies are never added together; conversion arrives with dated
 * exchange rates in a later release.
 */
export function totalsByCurrency(state: Pick<LedgerState, 'accounts' | 'entries' | 'postings'>, opts: BalanceOptions = {}): Map<string, Totals> {
  return totalsFromBalances(state.accounts, balancesByAccount(state, opts));
}

function totalsFromBalances(accounts: readonly Account[], balances: ReadonlyMap<string, number | null>): Map<string, Totals> {
  const out = new Map<string, Totals>();
  for (const a of accounts) {
    const bal = balances.get(a.id);
    if (bal === null || bal === undefined) continue;
    const t = out.get(a.currencyCode) ?? emptyTotals(a.currencyCode);
    out.set(a.currencyCode, t);
    t.accountCount += 1;
    if (ACCOUNT_TYPES[a.accountType].liability) t.debtAccountCount += 1;
    switch (ACCOUNT_TYPES[a.accountType].cls) {
      case 'cash': t.cash = addMinor(t.cash, bal); break;
      case 'investment': t.investments = addMinor(t.investments, bal); break;
      case 'other_asset': t.otherAssets = addMinor(t.otherAssets, bal); break;
      case 'credit_card': t.creditCardDebt = addMinor(t.creditCardDebt, owedFromBalance(bal)); break;
      case 'loan': t.loanDebt = addMinor(t.loanDebt, owedFromBalance(bal)); break;
      case 'other_debt': t.otherDebt = addMinor(t.otherDebt, owedFromBalance(bal)); break;
    }
  }
  for (const t of out.values()) {
    t.assets = addMinor(addMinor(t.cash, t.investments), t.otherAssets);
    t.liabilities = addMinor(addMinor(t.creditCardDebt, t.loanDebt), t.otherDebt);
    t.netWorth = addMinor(t.assets, -t.liabilities);
  }
  return out;
}

/** What deleting an account together with its entries would take away. */
export interface AccountDeleteImpact {
  /** Entries that touch the account, opening balance aside; `inTrash` of them are already in Recently deleted. */
  entries: number;
  inTrash: number;
  /** Other accounts whose balance changes, because a transfer between the two goes with it. */
  others: { accountId: string; currency: string; balanceChangeMinor: number }[];
}

export function accountDeleteImpact(accountId: string, state: Pick<LedgerState, 'accounts' | 'entries' | 'postings'>): AccountDeleteImpact {
  const touching = new Set(state.postings.filter((p) => p.ledgerKind === 'account' && p.ledgerId === accountId).map((p) => p.entryId));
  const entries = state.entries.filter((e) => touching.has(e.id) && e.kind !== 'opening');
  const before = balancesByAccount(state);
  const after = balancesByAccount({ ...state, entries: state.entries.filter((e) => !touching.has(e.id)), postings: state.postings.filter((p) => !touching.has(p.entryId)) });
  const others = state.accounts
    .filter((a) => a.id !== accountId)
    .map((a) => ({ accountId: a.id, currency: a.currencyCode, balanceChangeMinor: addMinor((after.get(a.id) ?? 0), -(before.get(a.id) ?? 0)) }))
    .filter((o) => o.balanceChangeMinor !== 0);
  return { entries: entries.length, inTrash: entries.filter((e) => !!e.deletedAt).length, others };
}
