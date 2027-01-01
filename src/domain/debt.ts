import { addDays, addMonths, daysInMonth, diffDays, inPeriod, makeDate, parts, type ISODate, type Period } from './dates';
import { addMinor } from './money';
import { accountBalance, balancesByAccount } from './ledger';
import { accountLine, isCounted, isLive, linesByEntry, transferParts, type Books } from './journal';
import { projectedMinimum, type DebtTerms } from './payoff';
import { ACCOUNT_TYPES, type Account, type CardStatement, type DebtProfile, type JournalEntry, type LedgerState, type PaymentFrequency, type Posting } from './types';

/** Credit limit in force on a date, from the limit history. Null when never set. */
export function creditLimitOn(account: Account, date: ISODate): number | null {
  let best: { effectiveDate: ISODate; limitMinor: number } | null = null;
  for (const l of account.debt?.creditLimits ?? []) {
    if (l.effectiveDate <= date && (!best || l.effectiveDate >= best.effectiveDate)) best = l;
  }
  return best ? best.limitMinor : null;
}

export interface CardSnapshot {
  /** What is owed now; negative means the card is in credit. */
  owedMinor: number;
  limitMinor: number | null;
  /** Limit minus owed; negative when over the limit. Null without a limit. */
  availableMinor: number | null;
  /** owed / limit as a fraction; null when the limit is missing or zero. */
  utilization: number | null;
}

/** Balance is the signed ledger balance (negative = owed). */
export function cardSnapshot(account: Account, balanceMinor: number, asOf: ISODate): CardSnapshot {
  const owedMinor = -balanceMinor;
  const limitMinor = creditLimitOn(account, asOf);
  return {
    owedMinor,
    limitMinor,
    availableMinor: limitMinor === null ? null : addMinor(limitMinor, -owedMinor),
    utilization: limitMinor && limitMinor > 0 ? Math.max(owedMinor, 0) / limitMinor : null,
  };
}

export interface OverallUtilization {
  utilization: number | null;
  owedMinor: number;
  limitMinor: number;
  /** Cards left out because they have no usable limit. */
  excludedCards: number;
}

/**
 * Total owed on cards with a limit / total of those limits. Cards without a
 * limit are excluded from both sides (and counted) so the figure is never
 * inflated. Only cards in the same currency should be passed in.
 */
export function overallUtilization(cards: readonly CardSnapshot[]): OverallUtilization {
  let owed = 0;
  let limit = 0;
  let excluded = 0;
  for (const c of cards) {
    if (!c.limitMinor || c.limitMinor <= 0) { excluded += 1; continue; }
    owed = addMinor(owed, Math.max(c.owedMinor, 0));
    limit = addMinor(limit, c.limitMinor);
  }
  return { utilization: limit > 0 ? owed / limit : null, owedMinor: owed, limitMinor: limit, excludedCards: excluded };
}

/* ------------------------------------------------------------------ */
/* Payments                                                            */
/* ------------------------------------------------------------------ */

export interface DebtPayment {
  entry: JournalEntry;
  /** Principal that reached the debt, in the debt's currency. */
  amountMinor: number;
  currencyCode: string;
  /** Fees and interest are charged in the paying account’s currency. */
  chargeCurrencyCode: string;
  interestMinor: number;
  feeMinor: number;
  fromAccountId: string;
}

const newestFirst = (a: DebtPayment, b: DebtPayment) =>
  a.entry.date < b.entry.date ? 1 : a.entry.date > b.entry.date ? -1 : b.entry.createdAt.localeCompare(a.entry.createdAt);

/**
 * Which transfers go into each account, indexed once per ledger. Only that link is cached: amounts,
 * status, deletion and dates are read from the entry and its lines each time, so an edit that keeps
 * the same number of records is still seen. The app never edits its entry and line arrays in place
 * (each change reads new ones), so the index is rebuilt whenever either array is replaced or resized.
 */
const paymentIndex = new WeakMap<readonly JournalEntry[], { postings: readonly Posting[]; entryCount: number; lineCount: number; byAccount: Map<string, { entry: JournalEntry; lines: readonly Posting[] }[]> }>();
function transfersInto(state: Books, accountId: string): { entry: JournalEntry; lines: readonly Posting[] }[] {
  let hit = paymentIndex.get(state.entries);
  if (!hit || hit.postings !== state.postings || hit.entryCount !== state.entries.length || hit.lineCount !== state.postings.length) {
    const lines = linesByEntry(state.postings);
    const byAccount = new Map<string, { entry: JournalEntry; lines: readonly Posting[] }[]>();
    for (const e of state.entries) {
      if (e.kind !== 'transfer') continue;
      const ls = lines.get(e.id) ?? [];
      const into = ls.find((l) => l.ledgerKind === 'account' && l.amountMinor > 0);
      if (!into) continue;
      const list = byAccount.get(into.ledgerId);
      if (list) list.push({ entry: e, lines: ls });
      else byAccount.set(into.ledgerId, [{ entry: e, lines: ls }]);
    }
    hit = { postings: state.postings, entryCount: state.entries.length, lineCount: state.postings.length, byAccount };
    paymentIndex.set(state.entries, hit);
  }
  return hit.byAccount.get(accountId) ?? [];
}

/** Live payments into an account (posted or pending), in ledger order, read fresh from each entry. */
function paymentsByAccountFor(state: Books, accountId: string): DebtPayment[] {
  const out: DebtPayment[] = [];
  for (const { entry: e, lines } of transfersInto(state, accountId)) {
    if (!isLive(e)) continue;
    const t = transferParts(lines);
    if (!t || t.destination.ledgerId !== accountId) continue;
    out.push({ entry: e, amountMinor: t.toAmountMinor, currencyCode: t.destination.currencyCode, chargeCurrencyCode: t.source.currencyCode, interestMinor: t.interestMinor, feeMinor: t.feeMinor, fromAccountId: t.source.ledgerId });
  }
  return out;
}

/** Payments into a debt (posted or pending), newest first. */
export function paymentsToDebt(accountId: string, state: Books): DebtPayment[] {
  return paymentsByAccountFor(state, accountId).sort(newestFirst);
}

/* ------------------------------------------------------------------ */
/* Statements                                                          */
/* ------------------------------------------------------------------ */

export type StatementStatus = 'upcoming' | 'due' | 'partially_paid' | 'paid' | 'overdue' | 'carried';

export const STATEMENT_STATUS_LABEL: Record<StatementStatus, string> = {
  upcoming: 'Upcoming',
  due: 'Payment due',
  partially_paid: 'Partially paid',
  paid: 'Paid',
  overdue: 'Overdue',
  carried: 'Carried into next bill',
};

export interface StatementProgress {
  statement: CardStatement;
  payments: DebtPayment[];
  paidMinor: number;
  /** Paid on or before the due date (decides overdue). */
  paidByDueMinor: number;
  remainingMinor: number;
  remainingMinimumMinor: number;
  status: StatementStatus;
  /** Negative when the due date has passed. */
  daysUntilDue: number;
}

/**
 * Works like a card issuer: a payment pays the latest bill that closed before
 * its date, and once a newer bill closes, an unpaid older one is carried into it
 * (the newer balance already includes it), so it is never owed twice. Without the
 * card's statements, only payments linked to this one count. A zero card balance
 * alone never marks a statement paid. Payments are indexed once per ledger.
 */
export function statementProgress(st: CardStatement, state: Books & { statements?: readonly CardStatement[] }, today: ISODate, leadDays: number): StatementProgress {
  const cardStatements = state.statements?.filter((s) => s.accountId === st.accountId) ?? [];
  const nextClose = cardStatements.reduce<ISODate | null>((m, s) => (s.statementDate > st.statementDate && (!m || s.statementDate < m) ? s.statementDate : m), null);
  // As issuers count it: a statement's balance includes everything through its closing day, so payments
  // after that day, through the next closing day, pay it (a late one marked for it pays the newer one it was
  // carried into).
  const pays = (e: JournalEntry) => (state.statements
    ? e.date > st.statementDate && (!nextClose || e.date <= nextClose)
    : e.statementId === st.id);
  const payments = paymentsByAccountFor(state, st.accountId).filter((p) => isCounted(p.entry) && p.entry.date <= today && pays(p.entry)).sort(newestFirst);
  const paid = payments.reduce((a, p) => addMinor(a, p.amountMinor), 0);
  const paidByDue = payments.filter((p) => p.entry.date <= st.dueDate).reduce((a, p) => addMinor(a, p.amountMinor), 0);
  const remaining = Math.max(st.statementBalanceMinor - paid, 0);
  const remainingMinimum = Math.max(st.minimumPaymentMinor - paid, 0);
  const daysUntilDue = diffDays(today, st.dueDate);
  let status: StatementStatus;
  if (st.statementBalanceMinor <= 0 || paid >= st.statementBalanceMinor) status = 'paid';
  else if (nextClose && nextClose <= today) status = 'carried';
  else if (daysUntilDue < 0 && paidByDue < st.minimumPaymentMinor) status = 'overdue';
  else if (paid > 0) status = 'partially_paid';
  else if (daysUntilDue <= leadDays) status = 'due';
  else status = 'upcoming';
  return { statement: st, payments, paidMinor: paid, paidByDueMinor: paidByDue, remainingMinor: remaining, remainingMinimumMinor: remainingMinimum, status, daysUntilDue };
}

/** Latest statement first. */
export function statementsFor(accountId: string, statements: readonly CardStatement[]): CardStatement[] {
  return statements.filter((s) => s.accountId === accountId).sort((a, b) => (a.statementDate < b.statementDate ? 1 : a.statementDate > b.statementDate ? -1 : 0));
}

/* ------------------------------------------------------------------ */
/* Charges                                                             */
/* ------------------------------------------------------------------ */

/**
 * Interest (and separately fees) charged on one debt: expenses charged to
 * the card or loan itself, plus the interest and fee parts of payments made
 * to it in its own currency. Foreign charges remain in the paying account’s reports.
 */
export function chargesForDebt(account: Account, state: Pick<LedgerState, 'entries' | 'postings' | 'categories'>, period?: Period): { interestMinor: number; feesMinor: number } {
  const keys = new Map(state.categories.map((c) => [c.id, c.systemKey ?? null]));
  const lines = linesByEntry(state.postings);
  let interest = 0;
  let fees = 0;
  for (const e of state.entries) {
    if (!isCounted(e)) continue;
    if (period && !inPeriod(e.date, period)) continue;
    const ls = lines.get(e.id) ?? [];
    if (e.kind === 'expense') {
      if (accountLine(ls)?.ledgerId !== account.id) continue;
      for (const l of ls) {
        if (l.ledgerKind !== 'category') continue;
        const key = keys.get(l.ledgerId);
        if (key === 'interest') interest = addMinor(interest, l.amountMinor);
        else if (key === 'fees') fees = addMinor(fees, l.amountMinor);
      }
    }
  }
  for (const p of paymentsByAccountFor(state, account.id)) {
    if (!isCounted(p.entry) || (period && !inPeriod(p.entry.date, period))) continue;
    if (p.chargeCurrencyCode !== account.currencyCode) continue;
    interest = addMinor(interest, p.interestMinor);
    fees = addMinor(fees, p.feeMinor);
  }
  return { interestMinor: interest, feesMinor: fees };
}

/* ------------------------------------------------------------------ */
/* Payment reminders                                                   */
/* ------------------------------------------------------------------ */

export type ReminderStatus = 'overdue' | 'due_today' | 'due_soon' | 'upcoming';

export interface UpcomingPayment {
  accountId: string;
  currency: string;
  dueDate: ISODate;
  /** Remaining minimum (or statement remainder once the minimum is met). Null when unknown; 0 when the usual minimum was already paid this cycle (estimates only). */
  amountMinor: number | null;
  /** statement: from a recorded statement; loan: from the loan schedule; estimate: from the card's usual due day. */
  source: 'statement' | 'loan' | 'estimate';
  label: 'minimum' | 'statement_balance' | 'installment';
  status: ReminderStatus;
  statementId?: string;
}

function stepFrequency(d: ISODate, f: string, n: number, anchorDay: number): ISODate {
  switch (f) {
    case 'weekly': return addDays(d, 7 * n);
    case 'biweekly': return addDays(d, 14 * n);
    case 'quarterly': return addMonths(d, 3 * n, anchorDay);
    case 'yearly': return addMonths(d, 12 * n, anchorDay);
    default: return addMonths(d, n, anchorDay);
  }
}

function reminderStatus(today: ISODate, due: ISODate, leadDays: number): ReminderStatus {
  const days = diffDays(today, due);
  if (days < 0) return 'overdue';
  if (days === 0) return 'due_today';
  if (days <= leadDays) return 'due_soon';
  return 'upcoming';
}

/** Optional remainders and satisfied estimates remain available to card detail only. */
/**
 * A card's usual minimum for a balance: the larger of the fixed amount and the percentage rule, never more
 * than the balance. Null when neither is known.
 */
export function cardMinimum(debt: Account['debt'], owedMinor: number): number | null {
  const floor = debt?.minimumPaymentMinor ?? null;
  const rate = debt?.minimumRateBp ?? null;
  if (floor === null && !rate) return null;
  return Math.min(Math.max(owedMinor, 0), projectedMinimum(Math.max(owedMinor, 0), floor ?? 0, rate ?? undefined));
}

/** Cards and loans of one currency, open ones only: the single list the payoff plan, Debt and More read. */
export function debtAccounts(accounts: readonly Account[], currency: string): Account[] {
  return accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability && !a.isArchived && a.currencyCode === currency);
}

/** Each debt's terms for the payoff plan: what's owed now, its rate, and its minimum rule. */
export function debtTerms(debts: readonly Account[], balances: ReadonlyMap<string, number | null>): DebtTerms[] {
  return debts.map((a) => ({ id: a.id, name: a.name, owedMinor: -(balances.get(a.id) ?? 0), aprBp: a.debt?.aprBp, minimumMinor: a.debt?.minimumPaymentMinor, minimumRateBp: a.debt?.minimumRateBp }));
}

/** This month's usual minimums across debts: each one's `cardMinimum` on what it owes now. */
export function monthlyMinimums(debts: readonly Account[], balances: ReadonlyMap<string, number | null>): number {
  return debts.reduce((n, a) => n + (cardMinimum(a.debt, -(balances.get(a.id) ?? 0)) ?? 0), 0);
}

/**
 * Money that must move by the due date, so it is held back: a minimum or a loan installment. A statement's
 * remainder once its minimum is paid is not, but it is still listed wherever payments are (see `payInFull`).
 */
export function paymentRequired(p: UpcomingPayment): boolean {
  return p.label !== 'statement_balance' && p.amountMinor !== 0;
}

/** The rest of a card statement after its minimum is paid: listed with every coming payment, never held back. */
export function payInFull(p: UpcomingPayment): boolean {
  return p.label === 'statement_balance' && p.amountMinor !== null && p.amountMinor > 0;
}

/** Every payment worth listing: what must be paid, and what should be paid in full to avoid interest. */
export function paymentListed(p: UpcomingPayment): boolean {
  return paymentRequired(p) || payInFull(p);
}

/** How a statement's remainder is described. At a known 0% rate there is no interest to avoid. */
export function payInFullNote(account: Pick<Account, 'debt'> | undefined): string {
  return account?.debt?.aprBp === 0 ? 'Rest of statement' : 'Pay in full to avoid interest';
}

/** Review the last estimated date without creating a second obligation or declaring arrears. */
export function recentEstimateReview(card: Account, state: Books & Pick<LedgerState, 'statements'>, today: ISODate, leadDays: number) {
  const day = card.debt?.paymentDueDay;
  if (card.isArchived || card.accountType !== 'credit_card' || !day) return null;
  const { y, m } = parts(today);
  const anchor = makeDate(y, m, Math.min(day, daysInMonth(y, m)));
  const dueDate = anchor < today ? anchor : addMonths(anchor, -1, day);
  if (diffDays(dueDate, today) > Math.max(1, leadDays)) return null;
  // The issuer's date can differ from the usual day. Prefer the recorded cycle.
  const statements = statementsFor(card.id, state.statements);
  if (statements.some((s) => s.dueDate >= dueDate || s.dueDate.slice(0, 7) === dueDate.slice(0, 7)
    || statementProgress(s, state, today, leadDays).remainingMinimumMinor > 0)) return null;
  const owedThen = -(accountBalance(card, state, { asOf: dueDate }) ?? 0);
  const owedNow = -(accountBalance(card, state, { asOf: today }) ?? 0);
  if (owedThen <= 0 || owedNow <= 0) return null;
  const minimum = cardMinimum(card.debt, owedThen);
  if (minimum === 0) return null;
  const since = addMonths(dueDate, -1, day);
  let onTime = 0;
  let late = 0;
  for (const p of paymentsToDebt(card.id, state)) {
    const e = p.entry;
    if (!isCounted(e) || e.statementId || e.date <= since || e.date > today) continue;
    if (e.date <= dueDate) onTime = addMinor(onTime, p.amountMinor);
    else late = addMinor(late, p.amountMinor);
  }
  const amountMinor = minimum == null ? null : Math.min(owedNow, Math.min(owedThen, minimum - onTime) - late);
  return amountMinor !== null && amountMinor <= 0 ? null : { dueDate, amountMinor };
}

/**
 * A loan's payment amounts by start date, oldest first. The history is used only while it ends at the
 * current amount: an older version of the app can change the amount without knowing about the history.
 */
function loanPayments(d: DebtProfile): { effectiveDate: ISODate; amountMinor: number }[] {
  const now = d.minimumPaymentMinor;
  if (!now || now <= 0) return [];
  const history = (d.paymentAmounts ?? []).filter((p) => p.amountMinor > 0).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
  return history.at(-1)?.amountMinor === now ? history : [{ effectiveDate: d.nextPaymentDate ?? '', amountMinor: now }];
}

/** The history to store when a loan's payment becomes `amountMinor` from `from` on. Null when one amount has always applied. */
export function withLoanPayment(before: DebtProfile | null | undefined, amountMinor: number | null, from: ISODate): DebtProfile['paymentAmounts'] {
  if (!before || !amountMinor) return null;
  if (amountMinor === before.minimumPaymentMinor) return before.paymentAmounts ?? null;
  const earlier = loanPayments(before).filter((p, i) => (i === 0 && !p.effectiveDate) || p.effectiveDate < from);
  if (!earlier.length || !before.nextPaymentDate) return null; // from the start of the schedule: a correction, not a change
  return [...earlier, { effectiveDate: from, amountMinor }];
}

const PERIODS_PER_YEAR: Record<PaymentFrequency, number> = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1 };

/**
 * Next payments across cards and loans, earliest first.
 * - Cards: every statement that is not paid; once its minimum is met the
 *   reminder shows the statement remainder until the due date passes.
 * - Cards with no unpaid statement but a known due day: an estimate.
 * - Loans: the schedule starting at the loan's stored nextPaymentDate (fixed at
 *   setup, never moved; this is where the real next due date comes from); each
 *   payment recorded on or after one period before that date covers one
 *   installment, so late payments still count. A payment only counts as an
 *   installment when it covers the loan's minimum payment: smaller payments
 *   add up, and the reminder shows what is still left of the installment. Each
 *   installment keeps the amount in force on its due date, and the part of a
 *   payment marked as extra principal covers no installment.
 */
export function upcomingPayments(state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'statements'>, today: ISODate, leadDays: number, horizonDays = 45): UpcomingPayment[] {
  const out: UpcomingPayment[] = [];
  const horizon = addDays(today, horizonDays);
  const balances = balancesByAccount(state, { asOf: today });
  for (const a of state.accounts) {
    if (a.isArchived || !ACCOUNT_TYPES[a.accountType].liability) continue;
    const d = a.debt ?? {};
    const payments = paymentsByAccountFor(state, a.id);
    if (a.accountType === 'credit_card') {
      const progress = statementsFor(a.id, state.statements).map((s) => statementProgress(s, state, today, leadDays));
      const open = progress.filter((p) => p.status !== 'paid' && p.status !== 'carried' && !(p.daysUntilDue < 0 && p.remainingMinimumMinor === 0));
      for (const p of open) {
        if (p.statement.dueDate > horizon) continue;
        const minLeft = p.remainingMinimumMinor > 0;
        out.push({ accountId: a.id, currency: a.currencyCode, dueDate: p.statement.dueDate, amountMinor: minLeft ? p.remainingMinimumMinor : p.remainingMinor, source: 'statement', label: minLeft ? 'minimum' : 'statement_balance', status: reminderStatus(today, p.statement.dueDate, leadDays), statementId: p.statement.id });
      }
      const coversToday = progress.some((p) => p.statement.dueDate >= today);
      // A guess from the usual due day only matters while something is owed, and never exceeds what is owed.
      const owed = Math.max(-(balances.get(a.id) ?? 0), 0);
      if (!open.length && !coversToday && d.paymentDueDay && owed > 0) {
        const { y, m } = parts(today);
        let due = makeDate(y, m, Math.min(d.paymentDueDay, daysInMonth(y, m)));
        if (due < today) due = addMonths(due, 1, d.paymentDueDay);
        // An earlier actual deadline in the same month already covered this cycle.
        if (progress.some((p) => p.statement.dueDate.slice(0, 7) === due.slice(0, 7))) continue;
        // A transfer explicitly applied to a statement belongs only to that statement.
        const since = addMonths(due, -1, d.paymentDueDay);
        let paidSince = 0;
        for (const pay of payments) {
          const e = pay.entry;
          if (!isCounted(e) || e.statementId || e.date <= since || e.date > today) continue;
          paidSince = addMinor(paidSince, pay.amountMinor);
        }
        const usual = cardMinimum(d, addMinor(owed, paidSince));
        const minLeft = usual !== null ? Math.min(Math.max(usual - paidSince, 0), owed) : null;
        if (due <= horizon) out.push({ accountId: a.id, currency: a.currencyCode, dueDate: due, amountMinor: minLeft, source: 'estimate', label: 'minimum', status: reminderStatus(today, due, leadDays) });
      }
    } else if (d.nextPaymentDate) {
      const freq = d.paymentFrequency ?? 'monthly';
      const anchorDay = parts(d.nextPaymentDate).d;
      const windowStart = stepFrequency(d.nextPaymentDate, freq, -1, anchorDay);
      const amounts = loanPayments(d);
      const dueOn = (n: number) => stepFrequency(d.nextPaymentDate!, freq, n, anchorDay);
      const installmentOn = (due: ISODate): number | null => (amounts.findLast((p) => p.effectiveDate <= due) ?? amounts[0])?.amountMinor ?? null;
      let count = 0;
      let totalMinor = 0;
      for (const pay of payments) {
        const e = pay.entry;
        if (!isCounted(e) || e.date > today || e.date <= windowStart) continue;
        const charges = pay.chargeCurrencyCode === pay.currencyCode ? addMinor(pay.interestMinor, pay.feeMinor) : 0;
        const towardSchedule = addMinor(pay.amountMinor, charges) - Math.max(e.extraPrincipalMinor ?? 0, 0);
        if (towardSchedule <= 0) continue;
        count += 1;
        totalMinor = addMinor(totalMinor, towardSchedule);
      }
      // With a known installment, only whole installments' worth of money moves the schedule on.
      let paid = amounts.length ? 0 : count;
      let partial = amounts.length ? totalMinor : 0;
      for (let next = installmentOn(dueOn(paid)); next !== null && partial >= next; next = installmentOn(dueOn(paid))) {
        partial -= next;
        paid += 1;
      }
      // Include every installment in range. Anchor each date to the original
      // schedule so a short month never moves the following month's due day.
      let outstanding = -(balances.get(a.id) ?? 0);
      // With a rate, each installment pays that period's interest first, so the balance falls by less
      // than the installment and the last payment comes later (an estimate: fees are unknown).
      const periodRate = d.aprBp ? d.aprBp / 10_000 / (PERIODS_PER_YEAR[freq] ?? 12) : 0;
      for (let n = paid; outstanding > 0; n++) {
        const due = dueOn(n);
        if (due > horizon) break;
        const installment = installmentOn(due);
        const interest = Math.round(outstanding * periodRate);
        const amountMinor = installment === null ? null : Math.min(outstanding + interest, installment - (n === paid ? partial : 0));
        out.push({ accountId: a.id, currency: a.currencyCode, dueDate: due, amountMinor, source: 'loan', label: 'installment', status: reminderStatus(today, due, leadDays) });
        if (amountMinor === null) break; // Cannot project a payoff without an installment.
        outstanding -= Math.max(amountMinor - interest, 0);
      }
    }
  }
  return out.sort((x, y) => (x.dueDate < y.dueDate ? -1 : x.dueDate > y.dueDate ? 1 : 0));
}

/* ------------------------------------------------------------------ */
/* Utilization levels                                                  */
/* ------------------------------------------------------------------ */

export type UtilizationLevel = 'low' | 'moderate' | 'high' | 'very_high';

/**
 * Plain bands for awareness: under 30% low, 30-50% moderate, 50-90% high,
 * 90% and over very high (including over the limit). Null without a limit.
 * A tracking aid, not a statement about any credit score.
 */
export function utilizationLevel(u: number | null): UtilizationLevel | null {
  if (u === null) return null;
  return u >= 0.9 ? 'very_high' : u >= 0.5 ? 'high' : u >= 0.3 ? 'moderate' : 'low';
}

export const UTILIZATION_LABEL: Record<UtilizationLevel, string> = { low: 'Low', moderate: 'Moderate', high: 'High', very_high: 'Very high' };
