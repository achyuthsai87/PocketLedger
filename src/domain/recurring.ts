import { addDays, addMonths, diffDays, isISODate, parts, type ISODate } from './dates';
import { entriesById, isLive } from './journal';
import { isMinor } from './money';
import { ACCOUNT_TYPES, type HandledOccurrence, type JournalEntry, type Account, type Category, type PaymentFrequency, type RecurringRule } from './types';

/**
 * Recurring rules propose entries; they never write any. A due date is "open"
 * until you confirm it (which records an ordinary entry) or skip it. Pausing a
 * rule or ending it simply stops new dates from appearing.
 */

export function stillHandled(h: HandledOccurrence, entry?: JournalEntry): boolean {
  return h.outcome === 'skipped' || !h.entryId || (!!entry && isLive(entry));
}

// Keep persisted links for Undo. Derive due dates from the unfiltered ledger
// so switching currencies cannot make a payment look deleted.
export function activeOccurrenceLinks(rules: RecurringRule[], entries: readonly JournalEntry[]): RecurringRule[] {
  const byId = entriesById(entries);
  return rules.map(rule => {
    const handled = rule.handled.filter(h => stillHandled(h, h.entryId ? byId.get(h.entryId) : undefined));
    return handled.length === rule.handled.length ? rule : { ...rule, handled };
  });
}

/** The n-th due date of a rule (n = 0 is the start date). */
export function occurrenceDate(start: ISODate, frequency: PaymentFrequency, n: number): ISODate {
  const anchor = parts(start).d;
  switch (frequency) {
    case 'weekly': return addDays(start, 7 * n);
    case 'biweekly': return addDays(start, 14 * n);
    case 'quarterly': return addMonths(start, 3 * n, anchor);
    case 'yearly': return addMonths(start, 12 * n, anchor);
    default: return addMonths(start, n, anchor);
  }
}

/** Longest stretch of overdue dates shown at once, so an old start date can't flood the list. */
export const MAX_OVERDUE = 12;

/** Every due date from the start up to `through`, in order, stopping at the rule's end date. */
export function occurrencesThrough(rule: Pick<RecurringRule, 'startDate' | 'frequency' | 'endDate'>, through: ISODate, limit = 600): ISODate[] {
  const out: ISODate[] = [];
  for (let n = 0; n < limit; n++) {
    const d = occurrenceDate(rule.startDate, rule.frequency, n);
    if (d > through || (rule.endDate && d > rule.endDate)) break;
    out.push(d);
  }
  return out;
}

// The cycle containing a date may be due later in the same calendar month.
function cycleAt(rule: Pick<RecurringRule, 'startDate' | 'frequency'>, start: ISODate): number {
  const a = parts(rule.startDate), b = parts(start);
  const months = (b.y - a.y) * 12 + b.m - a.m;
  const f = rule.frequency;
  const cycles = f === 'weekly' || f === 'biweekly'
    ? diffDays(rule.startDate, start) / (f === 'weekly' ? 7 : 14)
    : months / (f === 'quarterly' ? 3 : f === 'yearly' ? 12 : 1);
  return Math.max(0, Math.floor(cycles));
}

// Jump directly to the requested window, even for rules older than 600 cycles.
export function occurrencesBetween(rule: Pick<RecurringRule, 'startDate' | 'frequency' | 'endDate'>, start: ISODate, end: ISODate): ISODate[] {
  const stop = rule.endDate && rule.endDate < end ? rule.endDate : end;
  if (start > stop || rule.startDate > stop) return [];
  const last = cycleAt(rule, stop);
  const dates: ISODate[] = [];
  for (let n = cycleAt(rule, start); n <= last; n++) {
    const date = occurrenceDate(rule.startDate, rule.frequency, n);
    if (date > stop) return dates;
    if (date >= start) dates.push(date);
  }
  return dates;
}

export interface Occurrence {
  rule: RecurringRule;
  date: ISODate;
  /** Days until it is due; negative when it's past due. */
  daysUntil: number;
}

/** Dates that are due or past due and haven't been confirmed or skipped. Oldest first; only the latest MAX_OVERDUE. */
export function dueOccurrences(rules: readonly RecurringRule[], today: ISODate): Occurrence[] {
  const out: Occurrence[] = [];
  for (const rule of rules) {
    if (rule.isPaused) continue;
    const handled = new Set(rule.handled.map((h) => h.date));
    const stop = rule.endDate && rule.endDate < today ? rule.endDate : today;
    let added = 0;
    for (let n = cycleAt(rule, stop); n >= 0 && added < MAX_OVERDUE; n--) {
      const date = occurrenceDate(rule.startDate, rule.frequency, n);
      if (date > stop || handled.has(date)) continue;
      out.push({ rule, date, daysUntil: diffDays(today, date) });
      added++;
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.rule.name.localeCompare(b.rule.name)));
}

/** Dates after today within `days`, not yet handled (a date can be confirmed early). */
export function upcomingOccurrences(rules: readonly RecurringRule[], today: ISODate, days: number): Occurrence[] {
  const horizon = addDays(today, days);
  const out: Occurrence[] = [];
  for (const rule of rules) {
    if (rule.isPaused) continue;
    const handled = new Set(rule.handled.map((h) => h.date));
    for (const date of occurrencesBetween(rule, addDays(today, 1), horizon)) {
      if (date > today && !handled.has(date)) out.push({ rule, date, daysUntil: diffDays(today, date) });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.rule.name.localeCompare(b.rule.name)));
}

/** The next unhandled date after today, or null when the rule has ended or is paused. */
export function nextOccurrence(rule: RecurringRule, today: ISODate): ISODate | null {
  if (rule.isPaused) return null;
  const handled = new Set(rule.handled.map((h) => h.date));
  const first = cycleAt(rule, today);
  // At most one cycle is on/before today. Each skip consumes one handled date.
  for (let n = first; n <= first + handled.size + 1; n++) {
    const d = occurrenceDate(rule.startDate, rule.frequency, n);
    if (rule.endDate && d > rule.endDate) return null;
    if (d > today && !handled.has(d)) return d;
  }
  return null;
}

/** What it costs per month on average (for a rough total; weekly = 52/12 a month). */
export function monthlyEquivalent(amountMinor: number, frequency: PaymentFrequency): number {
  const perYear = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1 }[frequency];
  return Math.round((amountMinor * perYear) / 12);
}

export const FREQUENCY_LABEL: Record<PaymentFrequency, string> = {
  weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month', quarterly: 'Every 3 months', yearly: 'Every year',
};

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export interface RuleInput {
  name: string;
  kind: RecurringRule['kind'];
  accountId: string;
  toAccountId?: string | null;
  amountMinor: number;
  categoryId?: string | null;
  merchant?: string | null;
  frequency: PaymentFrequency;
  startDate: ISODate;
  endDate?: ISODate | null;
  isSubscription?: boolean | null;
  notes?: string | null;
}

const FREQUENCIES: PaymentFrequency[] = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];

export function validateRule(r: RuleInput, ctx: { accounts: readonly Account[]; categories: readonly Category[] }, today: ISODate): Record<string, string> {
  const e: Record<string, string> = {};
  const name = r.name?.trim() ?? '';
  if (!name) e.name = 'Give it a name, like “Rent” or “Netflix”.';
  else if (name.length > 60) e.name = 'Keep the name under 60 characters.';
  if (!isMinor(r.amountMinor) || r.amountMinor <= 0) e.amountMinor = 'Enter an amount above zero.';
  if (!['expense', 'income', 'transfer'].includes(r.kind)) e.kind = 'Choose expense, income or transfer.';
  if (!FREQUENCIES.includes(r.frequency)) e.frequency = 'Choose how often it repeats.';
  const acc = ctx.accounts.find((a) => a.id === r.accountId);
  if (!acc) e.accountId = 'Choose an account.';
  else if (acc.isArchived) e.accountId = 'This account is archived.';
  if (r.kind === 'transfer') {
    const to = ctx.accounts.find((a) => a.id === r.toAccountId);
    if (!to) e.toAccountId = 'Choose where the money goes.';
    else if (to.isArchived) e.toAccountId = 'This account is archived.';
    else if (acc && to.id === acc.id) e.toAccountId = 'Choose two different accounts.';
    else if (acc && to.currencyCode !== acc.currencyCode) e.toAccountId = 'Both accounts need the same currency. Record cross-currency transfers by hand.';
  } else {
    if (r.toAccountId) e.toAccountId = 'Only transfers have a second account.';
    const cat = ctx.categories.find((c) => c.id === r.categoryId);
    if (!r.categoryId) e.categoryId = 'Choose a category.';
    else if (!cat || cat.type !== r.kind) e.categoryId = r.kind === 'income' ? 'Choose an income category.' : 'Choose a spending category.';
    if (acc && r.kind === 'income' && ACCOUNT_TYPES[acc.accountType].liability) e.accountId = 'Income goes into a bank, cash or investment account.';
  }
  if (!isISODate(r.startDate)) e.startDate = 'Choose the first due date.';
  else if (diffDays(r.startDate, today) > 366) e.startDate = 'Start within the last year. Older dates would fill the list with past ones.';
  if (r.endDate) {
    if (!isISODate(r.endDate)) e.endDate = 'Choose a valid date.';
    else if (isISODate(r.startDate) && r.endDate < r.startDate) e.endDate = 'The end comes after the start.';
  }
  if (r.merchant && r.merchant.trim().length > 60) e.merchant = 'Keep it under 60 characters.';
  if (r.notes && r.notes.trim().length > 200) e.notes = 'Keep notes under 200 characters.';
  return e;
}

/** Problems with stored rules (used when a backup is imported). Reports; never repairs. */
export function checkRecurringIntegrity(rules: readonly RecurringRule[], ledger: { accounts: readonly Account[]; categories: readonly Category[] }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const known = new Set(ledger.accounts.map((a) => a.id));
  for (const r of rules) {
    if (typeof r.id !== 'string' || !r.id) { out.push('a recurring rule has no id'); continue; }
    if (seen.has(r.id)) out.push(`recurring rule: duplicate id ${r.id}`);
    seen.add(r.id);
    if (!Array.isArray(r.handled)) { out.push(`recurring rule ${r.id}: its history is damaged`); continue; }
    if (r.notMatched != null && (!Array.isArray(r.notMatched) || r.notMatched.some((x) => typeof x !== 'string'))) out.push(`recurring rule ${r.id}: its list of other payments is damaged`);
    for (const h of r.handled) if (!isISODate(h.date) || (h.outcome !== 'posted' && h.outcome !== 'skipped')) out.push(`recurring rule ${r.id}: a past date is invalid`);
    // Existing accounts may be archived by now; only the links and shape matter here.
    for (const [k, m] of Object.entries(validateRule({ ...r, startDate: isISODate(r.startDate) ? r.startDate : '2000-01-01' }, { accounts: ledger.accounts.map((a) => ({ ...a, isArchived: false })), categories: ledger.categories }, r.startDate))) {
      if (k === 'startDate') continue;
      const link = k === 'accountId' ? r.accountId : k === 'toAccountId' && r.kind === 'transfer' ? r.toAccountId : null;
      if (link && !known.has(link)) out.push(`recurring rule ${r.id}: “${r.name}” uses an account that no longer exists. Edit or delete it under Bills & recurring.`);
      // Older versions let an account in use change type or currency; the rule is intact and can still be edited.
      else if (!link || link === r.accountId && k === 'toAccountId') out.push(`recurring rule ${r.id}: ${m}`);
    }
    if (!isISODate(r.startDate)) out.push(`recurring rule ${r.id}: invalid start date`);
    if (out.length >= 50) break;
  }
  return out;
}
