import type { ISODate } from './dates';
import { accountBalance } from './ledger';
import { accountLine, entriesById, isCounted, isLive, linesByEntry } from './journal';
import { ACCOUNT_TYPES, type Account, type CardStatement, type JournalEntry, type LedgerState } from './types';

/**
 * Reconciling means making the app's cleared balance match what your bank or card says.
 * Only posted (cleared) entries are in that balance. A pending entry your bank has since
 * posted must be marked cleared first, otherwise the adjustment would absorb it and the
 * same money would be counted twice once it is cleared.
 */

type Books = Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'categories'>;

export interface PendingItem {
  entry: JournalEntry;
  /** Effect on this account's balance (negative = money out / more owed). */
  amountMinor: number;
}

/** Live pending entries on an account dated on or before `asOf`, oldest first. */
export function pendingOnAccount(accountId: string, state: Pick<Books, 'entries' | 'postings'>, asOf: ISODate): PendingItem[] {
  const entries = entriesById(state.entries);
  const sums = new Map<string, number>();
  for (const p of state.postings) {
    if (p.ledgerKind !== 'account' || p.ledgerId !== accountId) continue;
    const e = entries.get(p.entryId);
    if (!e || e.status !== 'pending' || !isLive(e) || e.date > asOf) continue;
    sums.set(e.id, (sums.get(e.id) ?? 0) + p.amountMinor);
  }
  return [...sums.entries()]
    .map(([id, amountMinor]) => ({ entry: entries.get(id) as JournalEntry, amountMinor }))
    .sort((a, b) => (a.entry.date < b.entry.date ? -1 : a.entry.date > b.entry.date ? 1 : 0));
}

export interface ReconcilePreview {
  /** The app's cleared balance on the date, counting the pending entries you marked as cleared. */
  ledgerMinor: number;
  /** What the bank says, in the app's sign (negative = owed). */
  bankMinor: number;
  /** bank − ledger: the adjustment that would be recorded. */
  differenceMinor: number;
  pending: PendingItem[];
  /** Pending entries still left out of the balance. */
  pendingLeftMinor: number;
}

export function reconcilePreview(account: Account, state: Books, bankMinor: number, asOf: ISODate, clearIds: ReadonlySet<string> = new Set()): ReconcilePreview {
  const pending = pendingOnAccount(account.id, state, asOf);
  const base = accountBalance(account, state, { asOf }) ?? 0;
  const cleared = pending.filter((p) => clearIds.has(p.entry.id)).reduce((s, p) => s + p.amountMinor, 0);
  const ledgerMinor = base + cleared;
  return {
    ledgerMinor, bankMinor, differenceMinor: bankMinor - ledgerMinor, pending,
    pendingLeftMinor: pending.filter((p) => !clearIds.has(p.entry.id)).reduce((s, p) => s + p.amountMinor, 0),
  };
}

/* ------------------------------------------------------------------ */
/* Statement check                                                     */
/* ------------------------------------------------------------------ */

export interface StatementCheck {
  /** What the books say was owed on the statement date (posted entries only). */
  owedPerBooksMinor: number;
  /** statement balance − books. Zero means they agree. */
  differenceMinor: number;
  status: 'matches' | 'differs';
  interest: { chargedMinor: number; recordedMinor: number; missingMinor: number };
  fees: { chargedMinor: number; recordedMinor: number; missingMinor: number };
}

/** Interest or fee lines recorded against a statement (expenses on that card linked to it). */
function recordedCharges(st: CardStatement, state: Books): { interest: number; fees: number } {
  const keys = new Map(state.categories.map((c) => [c.id, c.systemKey ?? null]));
  const lines = linesByEntry(state.postings);
  let interest = 0;
  let fees = 0;
  for (const e of state.entries) {
    if (e.statementId !== st.id || e.kind !== 'expense' || !isCounted(e)) continue;
    const ls = lines.get(e.id) ?? [];
    if (accountLine(ls)?.ledgerId !== st.accountId) continue;
    for (const l of ls) {
      if (l.ledgerKind !== 'category') continue;
      const k = keys.get(l.ledgerId);
      if (k === 'interest') interest += l.amountMinor;
      else if (k === 'fees') fees += l.amountMinor;
    }
  }
  return { interest, fees };
}

export function statementCheck(account: Account, st: CardStatement, state: Books): StatementCheck {
  const owed = -(accountBalance(account, state, { asOf: st.statementDate }) ?? 0);
  const rec = recordedCharges(st, state);
  const part = (charged: number, recorded: number) => ({ chargedMinor: charged, recordedMinor: recorded, missingMinor: Math.max(charged - recorded, 0) });
  return {
    owedPerBooksMinor: owed,
    differenceMinor: st.statementBalanceMinor - owed,
    status: st.statementBalanceMinor === owed ? 'matches' : 'differs',
    interest: part(st.interestChargedMinor ?? 0, rec.interest),
    fees: part(st.feesChargedMinor ?? 0, rec.fees),
  };
}

/** True for accounts whose balance is a debt. */
export const isLiabilityAccount = (a: Account): boolean => ACCOUNT_TYPES[a.accountType].liability;
