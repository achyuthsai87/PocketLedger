import { addDays, addMonths, diffDays, type ISODate } from './dates';
import { isCounted, isLive, linesByEntry } from './journal';
import { dueOccurrences, upcomingOccurrences } from './recurring';
import type { JournalEntry, LedgerState, Posting, RecurringRule } from './types';

/**
 * The app never decides on its own that two things are the same payment.
 * When it sees a likely match it asks, and until you answer it keeps both
 * (the safe side: more held back, never less).
 *
 * - billMatches: a recurring bill's due date and an entry you recorded
 *   yourself that look like the same payment. Yes links them; No keeps both.
 * - billSuggestions: charges you record by hand that repeat monthly. Yes makes
 *   them a recurring bill; No keeps them as everyday spending.
 */

type Books = Pick<LedgerState, 'accounts' | 'entries' | 'postings'>;

/** Entries already tied to a recurring rule, through a confirmed or linked date. */
export function linkedEntryIds(recurring: readonly RecurringRule[]): Set<string> {
  const out = new Set<string>();
  for (const r of recurring) for (const h of r.handled) if (h.entryId) out.add(h.entryId);
  return out;
}

const normalized = (s?: string | null) => s?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '';
// A known bill can vary more than an inferred one.
const matchesBillAmount = (a: number, b: number) => Math.max(a, b) <= 2 * Math.min(a, b);

const excludedSuggestionCategories = new Set(['sys-groceries', 'sys-dining']);
function similarCharges(amounts: number[]): boolean {
  const lowest = Math.min(...amounts);
  return Math.max(...amounts) - lowest <= Math.floor(lowest / 10);
}

/** How far either side of a due date a recorded payment can fall and still be asked about. */
const MATCH_DAYS = 5;
/** Due dates this far ahead are compared too. */
const AHEAD_DAYS = 35;

export interface BillMatch {
  rule: RecurringRule;
  date: ISODate;
  entry: JournalEntry;
  amountMinor: number;
}

/** One simple expense or income: an account line and a category line. */
export function simpleExpense(e: JournalEntry, lines: ReadonlyMap<string, readonly Posting[]>) {
  if (e.kind !== 'expense' && e.kind !== 'income') return null;
  const ps = lines.get(e.id) ?? [];
  const account = ps.find((p) => p.ledgerKind === 'account');
  const category = ps.find((p) => p.ledgerKind === 'category');
  const amountMinor = e.kind === 'income' ? -(category?.amountMinor ?? 0) : category?.amountMinor ?? 0;
  if (ps.length !== 2 || !account || !category || amountMinor <= 0) return null;
  return { kind: e.kind, accountId: account.ledgerId, categoryId: category.ledgerId, amountMinor, currency: category.currencyCode };
}

/**
 * Due bills (overdue, or within about a month) with an entry you recorded yourself on the same account and
 * category, within five days and a similar amount, that isn't linked to any bill and that you haven't said
 * is a different payment. Each entry and due date is asked about once, closest dates first.
 */
export function billMatches(state: Books, recurring: readonly RecurringRule[], today: ISODate): BillMatch[] {
  // Income too: pay that arrived early is asked about, so it isn't counted again on its usual day.
  const rules = recurring.filter((r) => (r.kind === 'expense' || r.kind === 'income') && !r.isPaused && r.categoryId);
  if (!rules.length) return [];
  const linked = linkedEntryIds(recurring);
  const lines = linesByEntry(state.postings);
  const due = [...dueOccurrences(rules, today), ...upcomingOccurrences(rules, today, AHEAD_DAYS)];
  const earliest = due.reduce<ISODate | null>((m, o) => (!m || o.date < m ? o.date : m), null);
  if (!earliest) return [];
  const from = addDays(earliest, -MATCH_DAYS);
  const pairs: (BillMatch & { gap: number })[] = [];
  for (const e of state.entries) {
    if (!isLive(e) || e.date < from || linked.has(e.id) || e.recurringOccurrenceId) continue;
    const x = simpleExpense(e, lines);
    if (!x) continue;
    for (const o of due) {
      const r = o.rule;
      const gap = Math.abs(diffDays(e.date, o.date));
      if (gap > MATCH_DAYS || r.kind !== x.kind || r.accountId !== x.accountId || r.categoryId !== x.categoryId || r.notMatched?.includes(e.id) || !matchesBillAmount(r.amountMinor, x.amountMinor)) continue;
      pairs.push({ rule: r, date: o.date, entry: e, amountMinor: x.amountMinor, gap });
    }
  }
  pairs.sort((a, b) => a.gap - b.gap || (a.date < b.date ? -1 : 1));
  const usedEntries = new Set<string>();
  const usedDates = new Set<string>();
  const out: BillMatch[] = [];
  for (const { gap: _gap, ...p } of pairs) {
    const k = `${p.rule.id}|${p.date}`;
    if (usedEntries.has(p.entry.id) || usedDates.has(k)) continue;
    usedEntries.add(p.entry.id);
    usedDates.add(k);
    out.push(p);
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

export interface BillSuggestion {
  /** Stable key for this payee on this account and category; stored when you say it isn't a bill. */
  key: string;
  name: string;
  accountId: string;
  categoryId: string;
  currency: string;
  /** The latest charge. */
  amountMinor: number;
  /** The monthly run found, oldest first. */
  charges: { id: string; date: ISODate; amountMinor: number }[];
}

export const suggestionKey = (accountId: string, categoryId: string, payee: string) => JSON.stringify([accountId, categoryId, normalized(payee)]);

/**
 * Payees you pay by hand about once a month: at least three months in a row, one charge a month, 25 to 35
 * days apart, highest at most 10% above lowest, latest in the last 40 days. Skip groceries and dining out.
 * Payees that already
 * have a recurring bill, charges already linked to one, and payees you said aren't bills are left out.
 */
export function billSuggestions(state: Books, recurring: readonly RecurringRule[], today: ISODate, dismissed: readonly string[] = []): BillSuggestion[] {
  const linked = linkedEntryIds(recurring);
  const lines = linesByEntry(state.postings);
  // A recurring bill starts within the last year, so older charges aren't used.
  const since = addDays(today, -366);
  type Charge = { id: string; date: ISODate; amountMinor: number; name: string };
  // A charge refunded in full wasn't really paid, so it can't make a monthly pattern.
  const refunded = new Map<string, number>();
  for (const e of state.entries) {
    if (e.kind !== 'refund' || !e.refundOfId || !isCounted(e)) continue;
    for (const p of lines.get(e.id) ?? []) if (p.ledgerKind === 'category' && p.amountMinor < 0) refunded.set(e.refundOfId, (refunded.get(e.refundOfId) ?? 0) - p.amountMinor);
  }
  const groups = new Map<string, { accountId: string; categoryId: string; currency: string; charges: Charge[] }>();
  for (const e of state.entries) {
    if (!isCounted(e) || e.date > today || e.date < since || linked.has(e.id) || e.recurringOccurrenceId) continue;
    const name = (e.merchant || e.description || '').trim();
    if (!normalized(name)) continue;
    const x = simpleExpense(e, lines);
    if (!x || excludedSuggestionCategories.has(x.categoryId) || (refunded.get(e.id) ?? 0) >= x.amountMinor) continue;
    const key = suggestionKey(x.accountId, x.categoryId, name);
    const g = groups.get(key) ?? { accountId: x.accountId, categoryId: x.categoryId, currency: x.currency, charges: [] };
    g.charges.push({ id: e.id, date: e.date, amountMinor: x.amountMinor, name });
    groups.set(key, g);
  }
  const ruled = new Set(recurring.filter((r) => r.kind === 'expense' && r.categoryId).flatMap((r) => [r.merchant, r.name].filter(Boolean).map((n) => suggestionKey(r.accountId, r.categoryId as string, n as string))));
  const skip = new Set(dismissed);
  const out: BillSuggestion[] = [];
  for (const [key, g] of groups) {
    if (ruled.has(key) || skip.has(key)) continue;
    const byMonth = new Map<string, Charge[]>();
    for (const c of g.charges) byMonth.set(c.date.slice(0, 7), [...(byMonth.get(c.date.slice(0, 7)) ?? []), c]);
    const latest = g.charges.reduce((m, c) => (c.date > m.date ? c : m));
    if (diffDays(latest.date, today) > 40 || byMonth.get(latest.date.slice(0, 7))!.length !== 1) continue;
    const run: Charge[] = [latest];
    for (;;) {
      const head = run[0]!;
      const prev = byMonth.get(addMonths(head.date, -1).slice(0, 7));
      if (prev?.length !== 1) break;
      const p = prev[0]!;
      const gap = diffDays(p.date, head.date);
      if (gap < 25 || gap > 35 || !similarCharges([...run, p].map((c) => c.amountMinor))) break;
      run.unshift(p);
    }
    if (run.length < 3) continue;
    out.push({ key, name: latest.name, accountId: g.accountId, categoryId: g.categoryId, currency: g.currency, amountMinor: latest.amountMinor, charges: run.map(({ name: _n, ...c }) => c) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Payments linked to a bill or in a suggested bill's monthly run: bills, not one-off purchases. */
export function billLikeIds(recurring: readonly RecurringRule[], suggestions: readonly BillSuggestion[]): Set<string> {
  const out = linkedEntryIds(recurring);
  for (const s of suggestions) for (const c of s.charges) out.add(c.id);
  return out;
}
