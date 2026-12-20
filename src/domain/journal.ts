import { isMinor, isSupportedCurrency } from './money';
import { ACCOUNT_TYPES, EQUITY_ACCOUNTS, type Account, type Category, type JournalEntry, type LedgerState, type Posting } from './types';

/**
 * Double-entry core.
 *
 * Every transaction is a journal entry made of lines (postings). Debits are
 * positive, credits negative, and the lines of one entry add up to exactly
 * zero in every currency. Money therefore never appears or disappears; it
 * only moves between ledger accounts:
 *
 *   Your accounts     bank, cash, investments   grow with debits  (+)
 *                     cards and loans           grow with credits (-)
 *   Categories        spending                  grow with debits  (+)
 *                     income                    grow with credits (-)
 *   Equity (hidden)   opening balances, balance adjustments, currency exchange
 *
 * With this sign convention an account's balance is simply the sum of its
 * lines: positive for money you have, negative for money you owe.
 */

export type Books = Pick<LedgerState, 'entries' | 'postings'>;

/** Counted in balances and reports: posted, not voided, not deleted. */
export function isCounted(e: JournalEntry): boolean {
  return e.status === 'posted' && !e.deletedAt;
}

/** Visible in lists (posted or pending), not voided or deleted. */
export function isLive(e: JournalEntry): boolean {
  return e.status !== 'void' && !e.deletedAt;
}

/**
 * Lookups are built once per array and reused: the app never edits its entry
 * and line arrays in place (each change reads new ones). The length check keeps
 * code that appends to an array, as tests do, correct.
 */
function cached<T, V>(cache: WeakMap<readonly T[], { n: number; v: V }>, list: readonly T[], build: () => V): V {
  const hit = cache.get(list);
  if (hit && hit.n === list.length) return hit.v;
  const v = build();
  cache.set(list, { n: list.length, v });
  return v;
}

const byIdCache = new WeakMap<readonly JournalEntry[], { n: number; v: ReadonlyMap<string, JournalEntry> }>();
export function entriesById(entries: readonly JournalEntry[]): ReadonlyMap<string, JournalEntry> {
  return cached(byIdCache, entries, () => new Map(entries.map((e) => [e.id, e])));
}

const linesCache = new WeakMap<readonly Posting[], { n: number; v: ReadonlyMap<string, readonly Posting[]> }>();
/** Lines grouped by the entry they belong to. */
export function linesByEntry(postings: readonly Posting[]): ReadonlyMap<string, readonly Posting[]> {
  return cached(linesCache, postings, () => {
    const map = new Map<string, Posting[]>();
    for (const p of postings) {
      const list = map.get(p.entryId);
      if (list) list.push(p);
      else map.set(p.entryId, [p]);
    }
    return map;
  });
}

/** Sum of lines per currency; every value is zero for a balanced entry. */
export function sumsByCurrency(lines: readonly Pick<Posting, 'amountMinor' | 'currencyCode'>[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const l of lines) sums.set(l.currencyCode, (sums.get(l.currencyCode) ?? 0) + l.amountMinor);
  return sums;
}

/**
 * The double-entry rule. Returns why a set of lines can't be a journal
 * entry, or null when debits equal credits in every currency.
 */
export function balanceProblem(lines: readonly Pick<Posting, 'amountMinor' | 'currencyCode'>[]): string | null {
  if (lines.length < 2) return 'needs at least two lines';
  for (const l of lines) {
    if (!isMinor(l.amountMinor) || l.amountMinor === 0) return 'every line needs a non-zero whole amount';
    if (!isSupportedCurrency(l.currencyCode)) return `unsupported currency ${String(l.currencyCode)}`;
  }
  for (const [currency, sum] of sumsByCurrency(lines)) {
    if (sum !== 0) return `debits and credits don’t balance in ${currency}`;
  }
  return null;
}

export class UnbalancedEntryError extends Error {
  constructor(problem: string) {
    super(`This entry can’t be saved: ${problem}. Nothing was changed.`);
    this.name = 'UnbalancedEntryError';
  }
}

/** Refuse to write anything that breaks the double-entry rule. */
export function assertBalanced(lines: readonly Pick<Posting, 'amountMinor' | 'currencyCode'>[]): void {
  const problem = balanceProblem(lines);
  if (problem) throw new UnbalancedEntryError(problem);
}

/* ------------------------------------------------------------------ */
/* Reading entries                                                     */
/* ------------------------------------------------------------------ */

/** The account line of an income, expense, refund, adjustment or opening entry. */
export function accountLine(lines: readonly Posting[]): Posting | undefined {
  return lines.find((l) => l.ledgerKind === 'account');
}

export function categoryLines(lines: readonly Posting[]): Posting[] {
  return lines.filter((l) => l.ledgerKind === 'category');
}

export interface TransferParts {
  /** The account money leaves (credited by amount + fee + interest). */
  source: Posting;
  /** The account money reaches (debited). */
  destination: Posting;
  /**
   * Everything that leaves the source, in its currency: principal + fee + interest.
   * This is the payment's amount as the paying account (and the person) sees it.
   */
  paidMinor: number;
  /** The part of paidMinor that is not a fee or interest: what is moved, or the principal of a debt payment. */
  principalMinor: number;
  /** Reaches the destination, in its currency. */
  toAmountMinor: number;
  feeMinor: number;
  interestMinor: number;
}

/** Read a transfer or debt payment back from its lines. */
export function transferParts(lines: readonly Posting[]): TransferParts | null {
  const accounts = lines.filter((l) => l.ledgerKind === 'account');
  const out = accounts.filter((l) => l.amountMinor < 0);
  const into = accounts.filter((l) => l.amountMinor > 0);
  if (accounts.length !== 2 || out.length !== 1 || into.length !== 1) return null;
  const source = out[0] as Posting;
  const destination = into[0] as Posting;
  let feeMinor = 0;
  let interestMinor = 0;
  for (const l of lines) {
    if (l.ledgerKind !== 'category') continue;
    if (l.role === 'fee') feeMinor += l.amountMinor;
    else if (l.role === 'interest') interestMinor += l.amountMinor;
  }
  const paidMinor = -source.amountMinor;
  return { source, destination, paidMinor, principalMinor: paidMinor - feeMinor - interestMinor, toAmountMinor: destination.amountMinor, feeMinor, interestMinor };
}

/** The amount a person thinks of as "the" amount of an entry. */
export function entryAmount(entry: JournalEntry, lines: readonly Posting[]): number {
  if (entry.kind === 'transfer') return transferParts(lines)?.paidMinor ?? 0;
  return Math.abs(accountLine(lines)?.amountMinor ?? 0);
}

/** Currency of the entry's main account (the source, for transfers). */
export function entryCurrency(entry: JournalEntry, lines: readonly Posting[]): string {
  if (entry.kind === 'transfer') return transferParts(lines)?.source.currencyCode ?? lines[0]?.currencyCode ?? '';
  return accountLine(lines)?.currencyCode ?? lines[0]?.currencyCode ?? '';
}

/** The live opening-balance entry of an account, if it has one. */
function openingEntryOf(accountId: string, state: Books): { entry: JournalEntry; line: Posting } | null {
  const entries = entriesById(state.entries);
  for (const p of state.postings) {
    if (p.ledgerKind !== 'account' || p.ledgerId !== accountId) continue;
    const e = entries.get(p.entryId);
    if (e && e.kind === 'opening' && !e.deletedAt) return { entry: e, line: p };
  }
  return null;
}

/** Signed opening balance (asset perspective; negative = owed). */
export function openingBalanceOf(accountId: string, state: Books): number {
  return openingEntryOf(accountId, state)?.line.amountMinor ?? 0;
}

/** True when anything other than its opening balance was ever recorded on the account. */
export function accountHasEntries(accountId: string, state: Books, opts: { includeDeleted?: boolean } = {}): boolean {
  const entries = entriesById(state.entries);
  return state.postings.some((p) => {
    if (p.ledgerKind !== 'account' || p.ledgerId !== accountId) return false;
    const e = entries.get(p.entryId);
    return !!e && e.kind !== 'opening' && (opts.includeDeleted || !e.deletedAt);
  });
}

/* ------------------------------------------------------------------ */
/* Ledger names                                                        */
/* ------------------------------------------------------------------ */

export type LineClass = 'asset' | 'liability' | 'income' | 'expense' | 'equity';

export const LINE_CLASS_LABEL: Record<LineClass, string> = {
  asset: 'Asset',
  liability: 'Liability',
  income: 'Income',
  expense: 'Expense',
  equity: 'Equity',
};

export function lineClass(l: Pick<Posting, 'ledgerKind' | 'ledgerId'>, accounts: Map<string, Account>, categories: Map<string, Category>): LineClass | null {
  if (l.ledgerKind === 'equity') return l.ledgerId in EQUITY_ACCOUNTS ? 'equity' : null;
  if (l.ledgerKind === 'category') {
    const c = categories.get(l.ledgerId);
    return c ? c.type : null;
  }
  const a = accounts.get(l.ledgerId);
  if (!a) return null;
  return ACCOUNT_TYPES[a.accountType].liability ? 'liability' : 'asset';
}

export function ledgerName(l: Pick<Posting, 'ledgerKind' | 'ledgerId'>, accounts: Map<string, Account>, categories: Map<string, Category>): string {
  if (l.ledgerKind === 'equity') return EQUITY_ACCOUNTS[l.ledgerId as keyof typeof EQUITY_ACCOUNTS] ?? 'Unknown';
  if (l.ledgerKind === 'category') return categories.get(l.ledgerId)?.name ?? 'Unknown category';
  return accounts.get(l.ledgerId)?.name ?? 'Unknown account';
}

/* ------------------------------------------------------------------ */
/* Checking the books                                                  */
/* ------------------------------------------------------------------ */

interface BooksCheck {
  currency: string;
  /** Posted, not deleted transactions with a line in this currency. */
  transactions: number;
  /** Opening-balance entries in this currency. */
  openings: number;
  debitsMinor: number;
  creditsMinor: number;
  /** What you own minus what you owe (posted balances). */
  netWorthMinor: number;
  openingMinor: number;
  incomeMinor: number;
  spendingMinor: number;
  adjustmentsMinor: number;
  exchangeMinor: number;
  /** netWorth = opening + income - spending + adjustments + exchange. */
  equationHolds: boolean;
}

export interface BooksReport {
  /** Ids of live entries whose lines don't balance (should always be empty). */
  unbalanced: string[];
  /** Lines pointing at an account, category or equity account that doesn't exist. */
  orphanLines: number;
  currencies: BooksCheck[];
  ok: boolean;
}

/**
 * Trial balance plus the accounting equation, per currency, over posted
 * entries. Each entry balances on its own, so the totals must too; this
 * check proves it on the actual stored data.
 */
export function checkBooks(state: Pick<LedgerState, 'accounts' | 'categories' | 'entries' | 'postings'>): BooksReport {
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const categories = new Map(state.categories.map((c) => [c.id, c]));
  const lines = linesByEntry(state.postings);
  const unbalanced: string[] = [];
  let orphanLines = 0;
  const per = new Map<string, BooksCheck>();
  const get = (currency: string) => {
    let c = per.get(currency);
    if (!c) {
      c = { currency, transactions: 0, openings: 0, debitsMinor: 0, creditsMinor: 0, netWorthMinor: 0, openingMinor: 0, incomeMinor: 0, spendingMinor: 0, adjustmentsMinor: 0, exchangeMinor: 0, equationHolds: true };
      per.set(currency, c);
    }
    return c;
  };
  for (const e of state.entries) {
    if (!isLive(e)) continue;
    const ls = lines.get(e.id) ?? [];
    if (balanceProblem(ls)) unbalanced.push(e.id);
    if (!isCounted(e)) continue;
    const seen = new Set<string>();
    for (const l of ls) {
      const c = get(l.currencyCode);
      if (!seen.has(l.currencyCode)) {
        seen.add(l.currencyCode);
        if (e.kind === 'opening') c.openings += 1;
        else c.transactions += 1;
      }
      if (l.amountMinor > 0) c.debitsMinor += l.amountMinor;
      else c.creditsMinor -= l.amountMinor;
      switch (lineClass(l, accounts, categories)) {
        case 'asset':
        case 'liability': c.netWorthMinor += l.amountMinor; break;
        case 'income': c.incomeMinor -= l.amountMinor; break;
        case 'expense': c.spendingMinor += l.amountMinor; break;
        case 'equity':
          if (l.ledgerId === 'eq-opening') c.openingMinor -= l.amountMinor;
          else if (l.ledgerId === 'eq-adjustments') c.adjustmentsMinor -= l.amountMinor;
          else c.exchangeMinor -= l.amountMinor;
          break;
        default: orphanLines += 1;
      }
    }
  }
  const currencies = [...per.values()].sort((a, b) => a.currency.localeCompare(b.currency));
  for (const c of currencies) {
    c.equationHolds = c.debitsMinor === c.creditsMinor
      && c.netWorthMinor === c.openingMinor + c.incomeMinor - c.spendingMinor + c.adjustmentsMinor + c.exchangeMinor;
  }
  return { unbalanced, orphanLines, currencies, ok: !unbalanced.length && !orphanLines && currencies.every((c) => c.equationHolds) };
}
