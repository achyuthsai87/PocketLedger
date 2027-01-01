import { linesByEntry, transferParts } from './journal';
import { addDays, addMonths, diffDays, periodContaining, shiftPeriod, type ISODate, type Period } from './dates';
import { wholePeriods } from './reports';
import { addMinor, sumMinor, currencyExponent } from './money';
import { allocatedByAccount } from './goals';
import { balancesByAccount } from './ledger';
import { dueOccurrences, upcomingOccurrences } from './recurring';
import { lastPayday, paydaysBetween, type PaySchedule } from './payday';
import { cashReserves, type SafeToSpendInput } from './safeToSpend';
import { linkedEntryIds } from './billQuestions';
import { ACCOUNT_TYPES, isSpendable, type Account, type LedgerState, type PaymentFrequency, type RecurringRule } from './types';

/**
 * Plan's payday views: where checking and cash are heading, read from the books and plans and never written
 * anywhere.
 *
 *   start         today's posted balance of checking and cash, less pending money going out
 *   then, by date recorded future outflows, recurring bills, income and transfers, card and loan payments
 *                 that are worked out, and paydays
 *   every day     the usual everyday spending (from the last three completed months)
 *
 * A payday with no recurring income rule near it is estimated from the pay actually recorded on recent
 * paydays: shown as a range, and only the low end is counted. A payday whose pay can't be estimated counts as
 * nothing. "It varies" has no paydays at all. Each currency is its own forecast.
 */

const isSaving = (a: Account) => !a.isArchived && !ACCOUNT_TYPES[a.accountType].liability && !isSpendable(a);

export type ForecastKind = 'pay' | 'income' | 'bill' | 'card' | 'loan' | 'saving' | 'move_in' | 'recorded' | 'pending';

export interface ForecastEvent {
  date: ISODate;
  label: string;
  kind: ForecastKind;
  /** Effect on checking and cash: negative leaves, positive arrives. The low end of a range. Null when unknown. */
  amountMinor: number | null;
  /** An estimated payday's range, when the pay varies. */
  range?: { lowMinor: number; highMinor: number };
  estimated: boolean;
  overdue: boolean;
  frequency?: PaymentFrequency;
  recurringRuleId?: string;
  /** Listed, not counted in the balance: a card statement's remainder once its minimum is paid. */
  optional?: boolean;
  /** How to describe an optional event, e.g. "Pay in full to avoid interest". */
  note?: string;
}

export interface PayEstimate {
  lowMinor: number;
  typicalMinor: number;
  highMinor: number;
  /** Recent paydays the estimate is read from. */
  count: number;
}

interface ForecastPoint { date: ISODate; balanceMinor: number }

interface StayAbove {
  /** Spend this much a day until `untilDate` (and skip these transfers to savings, if any). */
  slowDown: { paceMinor: number; untilDate: ISODate; skipped: ForecastEvent[]; newLowestMinor: number } | null;
  /** Move this much from savings by `byDate`. */
  fromSavings: { amountMinor: number; byDate: ISODate; fromAccountId: string; toAccountId: string; leftMinor: number; usesGoalMoney: boolean } | null;
}

export interface CashForecast {
  usual: UsualMonth | null;
  currency: string;
  from: ISODate;
  to: ISODate;
  startMinor: number;
  /** Usual everyday spending a day; null when there isn't enough history. */
  paceMinor: number | null;
  events: ForecastEvent[];
  points: ForecastPoint[];
  lowest: ForecastPoint;
  /** The first payday after today, when one is set. */
  nextPayday: ISODate | null;
  paydays: ISODate[];
  pay: PayEstimate | null;
  cushionMinor: number;
  /** short: below zero at some point. cushion: dips into the cushion. */
  status: 'none' | 'ok' | 'cushion' | 'short';
  stayAbove: StayAbove | null;
  /** Card and loan payments are only worked out to this date, when it is before the end of the forecast. */
  cardPaymentsUntil: ISODate | null;
  limitations: string[];
}

export interface UsualMonth {
  /** The completed months averaged, oldest first. */
  months: Period[];
  inMinor: number;
  billsMinor: number;
  goalsMinor: number;
  everydayMinor: number;
  /** In minus everything out; negative when more goes out than comes in. */
  netMinor: number;
  everydayPerDayMinor: number;
}

type Books = Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'categories'>;

/**
 * The last three completed months (fewer when the books are newer): income, bills and loan payments, money moved
 * to savings, and everything else spent. Card spending counts when it is spent, so card payments aren't counted.
 */
export function usualMonth(state: Books, currency: string, today: ISODate, prefs: SafeToSpendInput['prefs'], recurring: readonly RecurringRule[] = [], count = 3): UsualMonth | null {
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const current = periodContaining('month', today, prefs);
  const earlier = Array.from({ length: count }, (_, i) => shiftPeriod(current, i - count, prefs));
  const months = wholePeriods(state, earlier, currency);
  if (!months.length) return null;
  const from = months[0]!.start;
  const to = months[months.length - 1]!.end;
  const kind = new Map(state.categories.map((c) => [c.id, c.type]));
  const postings = linesByEntry(state.postings);
  let inMinor = 0, billsMinor = 0, goalsMinor = 0, everydayMinor = 0;
  // Bills are entries linked to a recurring bill. Payments made by hand count as everyday spending until you
  // add them to Bills (Home suggests it when they repeat monthly).
  const billIds = linkedEntryIds(recurring);
  for (const e of state.entries) if (e.recurringOccurrenceId) billIds.add(e.id);
  for (const e of state.entries) {
    if (e.deletedAt || e.status === 'void' || e.status === 'pending' || e.date < from || e.date > to) continue;
    const allLines = postings.get(e.id) ?? [];
    const lines = allLines.filter((p) => p.currencyCode === currency);
    const onCategory = (type: 'income' | 'expense') => lines.filter((p) => p.ledgerKind === 'category' && kind.get(p.ledgerId) === type).reduce((s, p) => addMinor(s, p.amountMinor), 0);
    if (e.kind === 'income') inMinor = addMinor(inMinor, -onCategory('income'));
    else if (e.kind === 'expense') {
      const spent = onCategory('expense');
      if (billIds.has(e.id)) billsMinor = addMinor(billsMinor, spent);
      else everydayMinor = addMinor(everydayMinor, spent);
    } else if (e.kind === 'refund') {
      const refund = onCategory('expense');
      if (e.refundOfId && billIds.has(e.refundOfId)) billsMinor = addMinor(billsMinor, refund);
      else everydayMinor = addMinor(everydayMinor, refund);
    } else if (e.kind === 'transfer') {
      const t = transferParts(allLines);
      if (!t) continue;
      const src = accounts.get(t.source.ledgerId);
      const dst = accounts.get(t.destination.ledgerId);
      if (!src || !dst || src.currencyCode !== currency) continue;
      // Use the source currency for cash leaving this pool. Loan payments
      // already include charges. Other transfers only spend their fees/interest.
      const dstType = ACCOUNT_TYPES[dst.accountType];
      if (!ACCOUNT_TYPES[src.accountType].liability && dstType.liability && dstType.cls !== 'credit_card') {
        billsMinor = addMinor(billsMinor, t.paidMinor);
      } else {
        billsMinor = addMinor(billsMinor, onCategory('expense'));
        if (isSpendable(src) && isSaving(dst)) goalsMinor = addMinor(goalsMinor, t.principalMinor);
        else if (isSaving(src) && isSpendable(dst)) goalsMinor = addMinor(goalsMinor, -t.principalMinor);
      }
    }
  }
  const n = months.length;
  const days = months.reduce((s, p) => s + diffDays(p.start, p.end) + 1, 0);
  const avg = (x: number) => Math.round(x / n);
  const everyday = Math.max(everydayMinor, 0);
  const out = { inMinor: avg(Math.max(inMinor, 0)), billsMinor: avg(Math.max(billsMinor, 0)), goalsMinor: avg(Math.max(goalsMinor, 0)), everydayMinor: avg(everyday) };
  return { months, ...out, netMinor: sumMinor([out.inMinor, -out.billsMinor, -out.goalsMinor, -out.everydayMinor]), everydayPerDayMinor: Math.round(everyday / Math.max(days, 1)) };
}

/** The pay recorded into checking and cash within three days of each recent payday, as a range. */
export function estimatePay(state: Books, currency: string, schedule: PaySchedule, today: ISODate): PayEstimate | null {
  const spendable = new Set(state.accounts.filter((a) => isSpendable(a) && a.currencyCode === currency).map((a) => a.id));
  const postings = linesByEntry(state.postings);
  const income = state.entries.filter((e) => !e.deletedAt && e.status === 'posted' && e.kind === 'income' && e.date <= today).map((e) => ({
    date: e.date,
    amount: (postings.get(e.id) ?? []).filter((p) => p.ledgerKind === 'account' && spendable.has(p.ledgerId) && p.currencyCode === currency && p.amountMinor > 0).reduce((s, p) => addMinor(s, p.amountMinor), 0),
  })).filter((x) => x.amount > 0);
  const amounts = paydaysBetween(schedule, addDays(today, -100), addDays(today, -1))
    .map((d) => income.filter((x) => x.date >= addDays(d, -3) && x.date <= addDays(d, 3) && x.date <= today).reduce((s, x) => addMinor(s, x.amount), 0))
    .filter((a) => a > 0)
    .sort((a, b) => a - b);
  if (!amounts.length) return null;
  const mid = amounts.length >> 1;
  const typical = amounts.length % 2 ? amounts[mid]! : amounts[mid - 1]! + Math.round((amounts[mid]! - amounts[mid - 1]!) / 2);
  return { lowMinor: amounts[0]!, typicalMinor: typical, highMinor: amounts[amounts.length - 1]!, count: amounts.length };
}

/** Balances day by day, today first. `pace` may change after a date; `skip` drops events. */
function simulate(start: number, events: readonly ForecastEvent[], from: ISODate, to: ISODate, paceOn: (d: ISODate) => number, skip?: ReadonlySet<ForecastEvent>): ForecastPoint[] {
  const byDate = new Map<ISODate, number>();
  for (const e of events) if (!skip?.has(e) && !e.optional && e.amountMinor) byDate.set(e.date, addMinor(byDate.get(e.date) ?? 0, e.amountMinor));
  let balance = addMinor(start, byDate.get(from) ?? 0);
  const points: ForecastPoint[] = [{ date: from, balanceMinor: balance }];
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) {
    balance = sumMinor([balance, byDate.get(d) ?? 0, -paceOn(d)]);
    points.push({ date: d, balanceMinor: balance });
  }
  return points;
}

/** The first date on or after `from` that falls on `day` of its month (short months use their last day). */
function nextDay(from: ISODate, day: number): ISODate {
  const here = addMonths(from, 0, day);
  return here >= from ? here : addMonths(from, 1, day);
}

/**
 * When a charge on a card is paid from the bank: the cycle closes on the close day on or after
 * the charge, and the payment is due on the next due day after that. Null when either day is unknown.
 */
function cardPaymentDate(card: Account, chargeDate: ISODate): ISODate | null {
  const close = card.debt?.statementCloseDay;
  const due = card.debt?.paymentDueDay;
  if (!close || !due) return null;
  return nextDay(addDays(nextDay(chargeDate, close), 1), due);
}

const lowestOf = (points: readonly ForecastPoint[]): ForecastPoint => points.reduce((m, p) => (p.balanceMinor < m.balanceMinor ? p : m), points[0]!);

export function cashForecast(input: SafeToSpendInput): CashForecast {
  const { state, today, currency } = input;
  const thisMonth = periodContaining('month', today, input.prefs);
  const to = shiftPeriod(thisMonth, 1, input.prefs).end;
  const spendable = state.accounts.filter((a) => isSpendable(a) && a.currencyCode === currency);
  const spendableIds = new Set(spendable.map((a) => a.id));
  const cushionMinor = Math.max(0, Math.trunc(input.cushionMinor ?? 0));
  const limitations: string[] = [];
  const reserves = cashReserves(input, to);
  const schedule = input.payday && input.payday.frequency !== 'varies' ? input.payday : null;
  const paydays = schedule ? paydaysBetween(schedule, addDays(today, 1), to) : [];
  const usual = usualMonth(state, currency, today, input.prefs, input.recurring);
  const base = { usual, currency, from: today, to, cushionMinor, nextPayday: paydays[0] ?? null, paydays };
  if (!spendable.length) {
    const p = { date: today, balanceMinor: 0 };
    return { ...base, startMinor: 0, paceMinor: null, events: [], points: [p], lowest: p, pay: null, status: 'none', stayAbove: null, cardPaymentsUntil: null, limitations: [`You have no checking or cash account in ${currency}.`] };
  }

  const events: ForecastEvent[] = [];
  // Recorded money: pending going out now, posted entries dated later.
  for (const l of reserves.lines) {
    if (l.key !== 'pending' && l.key !== 'future') continue;
    for (const it of l.items) {
      if (!it.amountMinor) continue;
      const date = l.key === 'pending' || !it.date || it.date < today ? today : it.date;
      events.push({ date, label: it.label, kind: l.key === 'pending' ? 'pending' : 'recorded', amountMinor: -it.amountMinor, estimated: false, overdue: false });
    }
  }
  // Outstanding bills still need funding. Missed deposits cannot fund them.
  let missedInflow = false;
  const rules = input.recurring.filter((r) => !r.isPaused);
  const byId = new Map(state.accounts.map((a) => [a.id, a]));
  const ruleIncome: ISODate[] = [];
  const cardCharges: { card: Account; date: ISODate; rule: (typeof rules)[number] }[] = [];
  for (const o of [...dueOccurrences(rules, today), ...upcomingOccurrences(rules, today, diffDays(today, to))]) {
    const { rule } = o;
    const from = byId.get(rule.accountId);
    if (!from || from.currencyCode !== currency || o.date > to) continue;
    const date = o.date < today ? today : o.date;
    const common = { date, label: rule.name, estimated: false, overdue: o.date < today, frequency: rule.frequency, recurringRuleId: rule.id };
    if (rule.kind === 'income') {
      if (!spendableIds.has(rule.accountId)) continue;
      if (common.overdue) { missedInflow = true; continue; }
      const nearPayday = schedule ? paydaysBetween(schedule, addDays(o.date, -3), addDays(o.date, 3)).length > 0 : false;
      if (nearPayday) ruleIncome.push(o.date);
      events.push({ ...common, kind: nearPayday ? 'pay' : 'income', amountMinor: rule.amountMinor });
    } else if (rule.kind === 'expense') {
      if (spendableIds.has(rule.accountId)) events.push({ ...common, kind: 'bill', amountMinor: -rule.amountMinor });
      else if (from.accountType === 'credit_card') cardCharges.push({ card: from, date: o.date, rule });
    } else {
      const dest = rule.toAccountId ? byId.get(rule.toAccountId) : undefined;
      if (!dest || dest.currencyCode !== currency || spendableIds.has(rule.accountId) === spendableIds.has(dest.id)) continue;
      if (spendableIds.has(dest.id) && common.overdue) { missedInflow = true; continue; }
      if (spendableIds.has(dest.id)) { events.push({ ...common, kind: 'move_in', amountMinor: rule.amountMinor }); continue; }
      const t = ACCOUNT_TYPES[dest.accountType];
      events.push({ ...common, kind: t.liability ? (t.cls === 'credit_card' ? 'card' : 'loan') : 'saving', amountMinor: -rule.amountMinor });
    }
  }
  if (missedInflow) limitations.push('Overdue income and transfers into checking or cash are excluded until recorded.');
  // Recurring transfers appear above. Only uncovered principal remains here.
  for (const c of reserves.debtOutflows) {
    if (c.kind !== 'card' && c.kind !== 'loan') continue;
    events.push({ date: c.date < today ? today : c.date, label: c.label, kind: c.kind, amountMinor: c.amountMinor === null ? null : -c.amountMinor, estimated: c.estimated, overdue: c.overdue });
  }
  // A statement's remainder once its minimum is paid: listed so it can be paid in full, left out of the balance.
  for (const c of reserves.commitments) {
    if (!c.optional || c.amountMinor === null) continue;
    events.push({ date: c.date, label: c.label, kind: c.kind, amountMinor: -c.amountMinor, estimated: false, overdue: false, optional: true, ...(c.note ? { note: c.note } : {}) });
  }
  if (state.accounts.some((a) => !a.isArchived && a.currencyCode === currency && a.accountType === 'credit_card')) {
    limitations.push('Only known statements or the next estimated card minimum are included. Later statements may change the forecast.');
  }
  // A bill charged to a card leaves the bank when that card's bill is paid. Charges already on a
  // recorded statement are in its payment above; later ones are added on their own due date.
  const lastClose = new Map<string, ISODate>();
  for (const s of state.statements) if (s.statementDate > (lastClose.get(s.accountId) ?? '')) lastClose.set(s.accountId, s.statementDate);
  const unplaced = new Set<string>();
  for (const c of cardCharges) {
    if (c.date <= (lastClose.get(c.card.id) ?? '')) continue;
    const due = cardPaymentDate(c.card, c.date < today ? today : c.date);
    if (!due) { unplaced.add(c.card.name); continue; }
    if (due > to) continue;
    events.push({ date: due, label: `${c.rule.name} (paid with ${c.card.name})`, kind: 'card', amountMinor: -c.rule.amountMinor, estimated: true, overdue: false, frequency: c.rule.frequency, recurringRuleId: c.rule.id });
  }
  if (unplaced.size) limitations.push(`Bills charged to ${[...unplaced].sort().join(', ')} aren’t counted because the card’s statement and due days aren’t set. Add them in the card’s details.`);
  // Paydays without a recurring income rule: estimated from recent pay, low end counted.
  const pay = schedule ? estimatePay(state, currency, schedule, today) : null;
  // Pay that came in early, within three days before a coming payday (and after the last one), is already
  // in today's balance, so that payday isn't counted again.
  const last = schedule ? lastPayday(schedule, today) : null;
  const lines = linesByEntry(state.postings);
  const paidEarly = (d: ISODate) => {
    const from = last && addDays(last, 4) > addDays(d, -3) ? addDays(last, 4) : addDays(d, -3);
    return state.entries.some((e) => !e.deletedAt && e.status === 'posted' && e.kind === 'income' && e.date >= from && e.date <= today
      && (lines.get(e.id) ?? []).some((p) => p.ledgerKind === 'account' && spendableIds.has(p.ledgerId) && p.amountMinor > 0));
  };
  for (const d of paydays) {
    if (ruleIncome.some((r) => Math.abs(diffDays(r, d)) <= 3)) continue;
    if (paidEarly(d)) continue;
    events.push({
      date: d, label: 'Payday', kind: 'pay', amountMinor: pay ? pay.lowMinor : null, estimated: true, overdue: false,
      ...(pay && pay.highMinor !== pay.lowMinor ? { range: { lowMinor: pay.lowMinor, highMinor: pay.highMinor } } : {}),
    });
  }
  if (input.payday && !schedule) limitations.push('Your payday varies, so no pay is counted ahead. Add income as a recurring rule to include it.');
  else if (!pay && paydays.length && events.some((e) => e.kind === 'pay' && e.amountMinor === null)) limitations.push('No pay is recorded near your recent paydays yet, so upcoming paydays count as nothing.');
  if (pay && pay.lowMinor !== pay.highMinor) limitations.push('Your pay has varied, so the lowest recent paycheck is counted.');

  const paceMinor = usual && usual.everydayPerDayMinor > 0 ? usual.everydayPerDayMinor : null;
  if (!paceMinor) limitations.push('There isn’t a completed month of spending yet, so everyday spending isn’t included.');

  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.label.localeCompare(b.label)));
  const startMinor = reserves.spendableMinor;
  const pace = paceMinor ?? 0;
  const points = simulate(startMinor, events, today, to, () => pace);
  const lowest = lowestOf(points);
  const status = lowest.balanceMinor < 0 ? 'short' : lowest.balanceMinor < cushionMinor ? 'cushion' : 'ok';
  const stayAbove = status === 'short' ? waysToStayAbove(state, input, startMinor, events, today, to, pace, lowest, points) : null;
  return { ...base, startMinor, paceMinor, events, points, lowest, pay, status, stayAbove, cardPaymentsUntil: null, limitations };
}

function waysToStayAbove(state: SafeToSpendInput['state'], input: SafeToSpendInput, start: number, events: ForecastEvent[], from: ISODate, to: ISODate, pace: number, lowest: ForecastPoint, points: ForecastPoint[]): StayAbove {
  const { currency } = input;
  // Slow down until the lowest day, skipping transfers to savings before it. The smallest cut that keeps every day at or above zero.
  let slowDown: StayAbove['slowDown'] = null;
  const skipped = events.filter((e) => e.kind === 'saving' && e.date <= lowest.date);
  const skip = new Set(skipped);
  const trial = (p: number) => simulate(start, events, from, to, (d) => (d <= lowest.date ? p : pace), skip);
  const ok = (p: number) => trial(p).every((x) => x.balanceMinor >= 0);
  if (ok(0) && (pace > 0 || skipped.length)) {
    let lo = 0, hi = pace;
    if (ok(pace)) lo = pace;
    else {
      while (hi - lo > 1) { const mid = lo + Math.floor((hi - lo) / 2); if (ok(mid)) lo = mid; else hi = mid; }
    }
    const unit = 10 ** currencyExponent(currency);
    const rounded = Math.floor(lo / unit) * unit; // a whole amount a day, rounded down so it still works
    const p = rounded > 0 && ok(rounded) ? rounded : lo;
    slowDown = { paceMinor: p, untilDate: lowest.date, skipped, newLowestMinor: lowestOf(trial(p)).balanceMinor };
  }
  // Move money in from savings before the first day below zero.
  let fromSavings: StayAbove['fromSavings'] = null;
  const step = 10 * 10 ** currencyExponent(currency);
  const amount = Math.ceil(-lowest.balanceMinor / step) * step;
  const firstBelow = points.find((p) => p.balanceMinor < 0)!;
  const byDate = firstBelow.date > from ? addDays(firstBelow.date, -1) : from;
  const balances = balancesByAccount(state, { asOf: input.today });
  const alloc = allocatedByAccount(input.goals.filter((g) => g.currencyCode === currency), input.contributions, input.today);
  const savings = state.accounts.filter((a) => isSaving(a) && a.currencyCode === currency && a.accountType === 'savings')
    .map((a) => ({ a, balance: balances.get(a.id) ?? 0, free: (balances.get(a.id) ?? 0) - Math.max(alloc.get(a.id) ?? 0, 0) }))
    .filter((x) => x.balance >= amount)
    .sort((x, y) => Number(y.free >= amount) - Number(x.free >= amount) || y.free - x.free);
  const into = state.accounts.filter((a) => isSpendable(a) && a.currencyCode === currency)
    .sort((x, y) => Number(y.accountType === 'checking') - Number(x.accountType === 'checking') || (balances.get(y.id) ?? 0) - (balances.get(x.id) ?? 0))[0];
  const best = savings[0];
  if (best && into && amount > 0) fromSavings = { amountMinor: amount, byDate, fromAccountId: best.a.id, toAccountId: into.id, leftMinor: best.balance - amount, usesGoalMoney: best.free < amount };
  return { slowDown, fromSavings };
}
