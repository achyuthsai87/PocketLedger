import { addMinor, allocate, sumMinor } from './money';
import { throughToday } from './analytics';
import { billMatches } from './billQuestions';
import { linesByEntry, transferParts } from './journal';
import { addDays, diffDays, periodContaining, type ISODate, type Period, type PeriodPrefs } from './dates';
import { paymentListed, paymentRequired, payInFullNote, statementProgress, statementsFor, upcomingPayments, type UpcomingPayment } from './debt';
import { budgetAmountFor, budgetPeriod, spendingLookup, budgetProgress, daysLeft } from './budgets';
import { goalSchedule } from './goalSchedule';
import { allocatedByAccount } from './goals';
import { balancesByAccount } from './ledger';
import { dueOccurrences, upcomingOccurrences } from './recurring';
import { isEssentialCategory } from './planning';
import { lastPayday, nextPayday, type PaySchedule } from './payday';
import { ACCOUNT_TYPES, isSpendable, type Account, type Budget, type Goal, type GoalContribution, type LedgerState, type RecurringRule } from './types';

/**
 * Safe to spend: money you could spend without missing something already
 * planned. Every figure is read from the books and your plans; nothing is
 * written anywhere.
 *
 *   spendable money  = posted balances of checking and cash accounts
 *                      (savings are not spendable money)
 *   minus, once each:
 *     pending money going out       (pending entries are not cleared)
 *     money set aside for goals     (kept in a spendable account)
 *     card and loan payments due    (through the end of this month)
 *     recent card purchases         (not on a statement yet; the money is already spent)
 *     recurring bills               (expenses paid from a spendable account)
 *     planned savings               (recurring transfers out to a non-spendable account)
 *     essentials still to buy       (room left in essential-category budgets, net of bills above;
 *                                    room in other budgets is shown, not held back)
 *
 *     your cushion                  (money you always keep; held back last)
 *
 * The window runs from today to your next payday when one is set, otherwise
 * to the end of the month, and always at least two weeks ahead, so rent due on
 * the 1st is held back before the month turns. Payments due on payday itself are held back,
 * because the pay may arrive later that day. Payments after payday are listed
 * but not held back: the next pay covers them.
 *
 * Never counted: expected income (not guaranteed, including a paycheck that is late), pending money coming in,
 * transfers between spendable accounts. A bill due on a card counts once it is charged. Planned transfers offset matching debt
 * requirements only up to the amount due by each deadline.
 * Each currency is its own calculation.
 */

type ReserveKey = 'future' | 'pending' | 'goals' | 'payments' | 'cards' | 'bills' | 'savings' | 'budgets' | 'cushion';

const RESERVE_LABEL: Record<ReserveKey, string> = {
  future: 'Upcoming recorded outflows',
  pending: 'Pending, not yet cleared',
  goals: 'Set aside for goals',
  payments: 'Card and loan payments',
  cards: 'Recent card purchases',
  bills: 'Recurring bills',
  savings: 'Planned savings',
  budgets: 'Essentials still to be bought (budgets)',
  cushion: 'Your cushion',
};

interface ReserveLine {
  key: ReserveKey;
  label: string;
  amountMinor: number;
  /** What the line is made of. Amounts can be null when they aren't known. */
  items: { label: string; date?: ISODate; amountMinor: number | null }[];
}

export interface Commitment {
  kind: 'card' | 'loan' | 'bill' | 'saving';
  label: string;
  date: ISODate;
  /** Null when the amount isn't known (a card with no minimum recorded). */
  amountMinor: number | null;
  overdue: boolean;
  /** Estimated from the card's usual due day rather than a recorded statement. */
  estimated: boolean;
  accountId?: string;
  recurringRuleId?: string;
  /** Due after payday and before the one after: listed, not held back. */
  afterPayday?: boolean;
  /** Listed so it can be paid, never held back: a card statement's remainder once its minimum is paid. */
  optional?: boolean;
  /** How to describe an optional payment, e.g. "Pay in full to avoid interest". */
  note?: string;
}

export interface SafeToSpend {
  currency: string;
  asOf: ISODate;
  /** From the start of this month to the last day the money has to cover: the next payday, or the end of the month (at least two weeks ahead). */
  period: Period;
  /** With no payday near the end of a month: the period runs past it, to two weeks from today. */
  pastMonthEnd: boolean;
  /** The next payday, when a payday is set and isn't "it varies". */
  payday: ISODate | null;
  /** A scheduled payday that has passed with no pay recorded since, if any. Nothing is assumed about it. */
  latePayday: ISODate | null;
  /** Days today's money has to last: up to the day before payday, or to the end of the month (today included). */
  daysLeft: number;
  /**
   * none: no checking or cash account in this currency. short: obligations are more than the money available.
   * cushion: the obligations are covered, but only by using some of your cushion.
   */
  status: 'none' | 'ok' | 'short' | 'cushion';
  spendableMinor: number;
  lines: ReserveLine[];
  reservedMinor: number;
  /** The cushion held back (0 when none is set). Included in reservedMinor. */
  cushionMinor: number;
  /** Spendable minus reserved. Negative means a shortfall (or, with status cushion, cushion used). */
  restOfMonthMinor: number;
  /** An even daily pace of restOfMonth; 0 when short. */
  perDayMinor: number;
  shortfallMinor: number;
  commitments: Commitment[];
  /** Money that may arrive but isn't counted. */
  expectedIncomeMinor: number;
  pendingInMinor: number;
  /** Room left in budgets for non-essential categories. Not held back; a suggested amount for extras. */
  discretionaryBudgetMinor: number;
  /** What is free if you also keep to those extras budgets (the old, more cautious figure). Can be negative. */
  cautiousRestMinor: number;
  limitations: string[];
}

export interface SafeToSpendInput {
  state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'categories' | 'statements'>;
  recurring: readonly RecurringRule[];
  budgets: readonly Budget[];
  goals: readonly Goal[];
  contributions: readonly GoalContribution[];
  today: ISODate;
  currency: string;
  prefs: PeriodPrefs;
  leadDays: number;
  /** When you're paid. Absent, null or "it varies": the money has to last to the end of the month. */
  payday?: PaySchedule | null;
  /** Money always kept in checking and cash, in this currency's minor units. */
  cushionMinor?: number;
}


// Home reserves through payday and shows later reminders separately.
// Plan uses the same payment matching through the last day on its chart.
export function cashReserves(input: SafeToSpendInput, end: ISODate, listUntil = end) {
  const { state, today, currency } = input;
  const spendable = state.accounts.filter((a) => isSpendable(a) && a.currencyCode === currency);
  const spendableIds = new Set(spendable.map((a) => a.id));
  const balances = balancesByAccount(state, { asOf: today });
  const name = new Map(state.accounts.map((a) => [a.id, a.name]));
  const limitations: string[] = [];
  const lines: ReserveLine[] = [];
  const commitments: Commitment[] = [];
  const debtOutflows: Commitment[] = [];
  const line = (key: ReserveKey): ReserveLine => {
    let l = lines.find((x) => x.key === key);
    if (!l) { l = { key, label: RESERVE_LABEL[key], amountMinor: 0, items: [] }; lines.push(l); }
    return l;
  };
  const add = (key: ReserveKey, label: string, amountMinor: number | null, date?: ISODate) => {
    const l = line(key);
    l.items.push({ label, date, amountMinor });
    if (amountMinor) l.amountMinor = addMinor(l.amountMinor, amountMinor);
  };

  const spendableMinor = spendable.reduce((s, a) => addMinor(s, (balances.get(a.id) ?? 0)), 0);
  // Future posted entries are outside today's balance. Reserve cash leaving
  // this period without treating a future paycheck as available.
  const scheduled: { accountId: string; date: ISODate; left: number; statementId?: string | null }[] = [];
  const pendingByStatement = new Map<string, number>();
  // Pending payments to a card or loan that aren't tied to a statement: already reserved as pending, so they
  // cover that account's next payment instead of being held back a second time.
  const pendingByAccount = new Map<string, number>();
  const postings = linesByEntry(state.postings);
  // These amounts already reserve cash but are absent from posted budget progress.
  // Cash held back that goes to each card, so its purchases aren't held back a second time.
  const heldForCard = new Map<string, number>();
  const holdForCard = (id: string, amountMinor: number) => heldForCard.set(id, addMinor((heldForCard.get(id) ?? 0), amountMinor));
  const reservedExpenses: { categoryId?: string | null; date: ISODate; amountMinor: number }[] = [];
  const expenseIds = new Set(state.categories.filter(c => c.type === 'expense').map(c => c.id));
  let pendingInMinor = 0;
  for (const e of state.entries) {
    const future = e.status === 'posted' && e.date > today && e.date <= end;
    if (e.deletedAt || (!future && e.status !== 'pending')) continue;
    const entryLines = postings.get(e.id) ?? [];
    const transfer = e.kind === 'transfer' ? transferParts(entryLines) : null;
    let out = 0;
    let incoming = 0;
    for (const p of entryLines) {
      if (p.ledgerKind !== 'account' || !spendableIds.has(p.ledgerId)) continue;
      if (p.amountMinor < 0) out = addMinor(out, -p.amountMinor);
      else incoming = addMinor(incoming, p.amountMinor);
    }
    // Both legs must be in this currency's spendable pool. Never net a
    // separate deposit against a withdrawal, even when the amounts match.
    if (transfer && out && incoming) out = Math.max(0, out - incoming);
    else if (!future) pendingInMinor = addMinor(pendingInMinor, incoming);
    if (!out) continue;
    if (transfer && transfer.destination.currencyCode === currency) holdForCard(transfer.destination.ledgerId, transfer.toAmountMinor);
    if (future) {
      add('future', e.description || e.merchant || 'Recorded outflow', out, e.date);
      if (transfer && transfer.destination.currencyCode === currency) {
        scheduled.push({ accountId: transfer.destination.ledgerId, date: e.date, left: transfer.toAmountMinor, statementId: e.statementId });
      }
      continue;
    }
    add('pending', e.description || e.merchant || 'Pending entry', out, e.date);
    for (const p of entryLines) {
      if (!e.excludeBudget && p.ledgerKind === 'category' && expenseIds.has(p.ledgerId) && p.currencyCode === currency && p.amountMinor > 0) {
        reservedExpenses.push({ categoryId: p.ledgerId, date: e.date, amountMinor: p.amountMinor });
      }
    }
    // Only the linked principal overlaps a minimum. Fees stay reserved in full.
    if (e.statementId && transfer && transfer.destination.currencyCode === currency) {
      pendingByStatement.set(e.statementId, addMinor((pendingByStatement.get(e.statementId) ?? 0), transfer.toAmountMinor));
    } else if (transfer && transfer.destination.currencyCode === currency) {
      pendingByAccount.set(transfer.destination.ledgerId, addMinor((pendingByAccount.get(transfer.destination.ledgerId) ?? 0), transfer.toAmountMinor));
    }
  }

  // Money already labelled for goals, when it sits in a spendable account.
  const alloc = allocatedByAccount(input.goals.filter((g) => g.currencyCode === currency), input.contributions, input.today);
  for (const [accountId, amount] of alloc) {
    if (spendableIds.has(accountId) && amount > 0) add('goals', `Goals kept in ${name.get(accountId) ?? 'an account'}`, amount);
  }
  for (const goal of input.goals) {
    if (!goal.savingsPlan?.reserve || goal.currencyCode !== currency) continue;
    const plan = goalSchedule(goal, input.contributions, today);
    // Fund the current installment even when its deadline falls after payday.
    // The horizon total already includes it when due, so never add both.
    const amount = plan ? Math.max(plan.amount, plan.dueThrough(end)) : 0;
    if (plan && amount > 0) add('goals', 'Planned for ' + goal.name, amount, plan.next);
  }
  const unlinked = input.goals.filter((g) => g.currencyCode === currency && !g.isArchived && !g.accountId);
  if (unlinked.length) limitations.push(`${unlinked.length === 1 ? 'A goal isn’t' : `${unlinked.length} goals aren’t`} tied to an account, so ${unlinked.length === 1 ? 'its' : 'their'} saved money isn’t held back here. Choose where the money is kept on the goal.`);

  // Recurring items in the window: due or overdue, plus the rest of the period.
  const rules = input.recurring.filter((r) => !r.isPaused);
  const window = [...dueOccurrences(rules, today), ...upcomingOccurrences(rules, today, Math.max(diffDays(today, listUntil), 0))]
    .filter((o) => o.date <= listUntil);
  let expectedIncomeMinor = 0;
  for (const { rule, date } of window) {
    const from = state.accounts.find((a) => a.id === rule.accountId);
    if (!from || from.currencyCode !== currency) continue;
    const overdue = date < today;
    const later = date > end;
    if (rule.kind === 'income') {
      if (later || overdue) continue;
      if (spendableIds.has(rule.accountId)) expectedIncomeMinor = addMinor(expectedIncomeMinor, rule.amountMinor);
    } else if (rule.kind === 'expense') {
      if (!spendableIds.has(rule.accountId)) continue; // on a card: counted when the card is paid
      // A payment you recorded that looks like this bill is never assumed to be it: both are held back
      // until you answer the question on Home (see billMatches).
      if (later) {
        commitments.push({ kind: 'bill', label: rule.name, date, amountMinor: rule.amountMinor, overdue: false, estimated: false, accountId: rule.accountId, afterPayday: true });
        continue;
      }
      add('bills', rule.name, rule.amountMinor, date);
      commitments.push({ kind: 'bill', label: rule.name, date, amountMinor: rule.amountMinor, overdue, estimated: false, accountId: rule.accountId });
      reservedExpenses.push({ categoryId: rule.categoryId, date, amountMinor: rule.amountMinor });
    } else {
      const to = rule.toAccountId ? state.accounts.find((a) => a.id === rule.toAccountId) : undefined;
      if (!spendableIds.has(rule.accountId) || !to || to.currencyCode !== currency) continue;
      if (spendableIds.has(to.id)) continue; // between your own spendable accounts: nothing leaves
      if (later) {
        commitments.push({ kind: ACCOUNT_TYPES[to.accountType].liability ? (ACCOUNT_TYPES[to.accountType].cls === 'credit_card' ? 'card' : 'loan') : 'saving', label: rule.name, date, amountMinor: rule.amountMinor, overdue: false, estimated: false, accountId: to.id, recurringRuleId: rule.id, afterPayday: true });
        continue;
      }
      if (ACCOUNT_TYPES[to.accountType].liability) {
        scheduled.push({ accountId: to.id, date, left: rule.amountMinor });
        holdForCard(to.id, rule.amountMinor);
        add('payments', `${rule.name} (to ${to.name})`, rule.amountMinor, date);
        commitments.push({ kind: ACCOUNT_TYPES[to.accountType].cls === 'credit_card' ? 'card' : 'loan', label: rule.name, date, amountMinor: rule.amountMinor, overdue, estimated: false, accountId: to.id, recurringRuleId: rule.id });
      } else {
        add('savings', `${rule.name} (to ${to.name})`, rule.amountMinor, date);
        commitments.push({ kind: 'saving', label: rule.name, date, amountMinor: rule.amountMinor, overdue, estimated: false, accountId: to.id, recurringRuleId: rule.id });
      }
    }
  }

  // Card and loan payments due before the period ends (overdue ones included).
  const horizon = Math.max(diffDays(today, listUntil), 1);
  const upcoming = upcomingPayments(state, today, input.leadDays, horizon).filter((p) => p.currency === currency && p.dueDate <= listUntil);
  const reminders = upcoming.filter((p) => p.dueDate <= end);
  const labelOf = (p: UpcomingPayment, a: Account | undefined) => `${a?.name ?? 'Account'}${p.label === 'minimum' ? ' (minimum)' : p.label === 'installment' ? ' (installment)' : p.label === 'statement_balance' ? ' (rest of statement)' : ''}`;
  // What must be paid is held back; a statement's remainder is listed beside it, never held back.
  const optionalOf = (p: UpcomingPayment, a: Account | undefined) => (paymentRequired(p) ? {} : { optional: true, note: payInFullNote(a) });
  for (const p of upcoming) {
    if (p.dueDate <= end || !paymentListed(p)) continue;
    const a = state.accounts.find((x) => x.id === p.accountId);
    commitments.push({ kind: a?.accountType === 'credit_card' ? 'card' : 'loan', label: labelOf(p, a), date: p.dueDate, amountMinor: p.amountMinor, overdue: false, estimated: p.source === 'estimate', accountId: p.accountId, afterPayday: true, ...optionalOf(p, a) });
  }
  // Use restricted transfers first so a flexible plan can cover a later cycle.
  scheduled.sort((a, b) => Number(!!b.statementId) - Number(!!a.statementId));
  for (const p of reminders) {
    if (!paymentListed(p)) continue;
    const required = paymentRequired(p);
    const a = state.accounts.find((x) => x.id === p.accountId);
    const label = labelOf(p, a);
    const linkedPending = p.statementId ? pendingByStatement.get(p.statementId) ?? 0 : 0;
    const loose = p.amountMinor === null ? 0 : Math.min(pendingByAccount.get(p.accountId) ?? 0, Math.max(p.amountMinor - linkedPending, 0));
    if (loose) pendingByAccount.set(p.accountId, (pendingByAccount.get(p.accountId) ?? 0) - loose);
    const pending = addMinor(linkedPending, loose);
    let reserve = p.amountMinor === null ? null : Math.max(p.amountMinor - pending, 0);
    // Consume each planned dollar once, earliest deadline first. A later
    // transfer cannot cover an earlier obligation. Reminders remain unpaid.
    let covered = 0;
    for (const plan of scheduled) {
      if (!reserve) break;
      if (plan.accountId !== p.accountId || plan.date > p.dueDate || !plan.left) continue;
      if (plan.statementId && plan.statementId !== p.statementId) continue;
      const used = Math.min(plan.left, reserve);
      plan.left = addMinor(plan.left, -used);
      reserve = addMinor(reserve, -used);
      covered = addMinor(covered, used);
    }
    const remainingLabel = covered ? label + ' after planned transfers' : label;
    if (!required) {
      // Listed with what's left after pending and planned payments, so it's never shown twice; nothing held back.
      if (reserve) commitments.push({ kind: 'card', label: remainingLabel, date: p.dueDate, amountMinor: reserve, overdue: false, estimated: false, accountId: p.accountId, ...optionalOf(p, a) });
      continue;
    }
    if (reserve) holdForCard(p.accountId, reserve);
    if (reserve !== 0) add('payments', pending ? remainingLabel + ' after reserved payment' : remainingLabel, reserve, p.dueDate);
    const amountMinor = p.amountMinor === null ? null : p.amountMinor - covered;
    // Pending cash has already left the forecast pool, but the reminder
    // stays open until the payment posts.
    const reminder: Commitment = { kind: a?.accountType === 'credit_card' ? 'card' : 'loan', label: remainingLabel, date: p.dueDate, amountMinor, overdue: p.status === 'overdue', estimated: p.source === 'estimate', accountId: p.accountId };
    if (amountMinor !== 0) commitments.push(reminder);
    if (reserve !== 0) debtOutflows.push({ ...reminder, amountMinor: reserve });
    if (p.amountMinor === null) limitations.push(`${a?.name ?? 'An account'} has a payment due ${p.dueDate} but no amount is known. Enter a minimum payment so it can be held back.`);
    // Say plainly that the minimum, not the whole statement, is held back.
    const st = p.label === 'minimum' && p.statementId ? state.statements.find((s) => s.id === p.statementId) : undefined;
    const full = st ? statementProgress(st, state, today, input.leadDays).remainingMinor : 0;
    if (st && p.amountMinor !== null && full > p.amountMinor) {
      limitations.push(`Only ${a?.name ?? 'the card'}’s minimum is held back. Paying the full statement balance by ${p.dueDate} usually avoids interest, so set the rest aside too if you can.`);
    }
  }

  const asking = billMatches(state, input.recurring, today).filter((m) => m.rule.kind === 'expense' && m.date <= listUntil && spendableIds.has(m.rule.accountId));
  if (asking.length) limitations.push(asking.length === 1
    ? `${asking[0]!.rule.name} may already be recorded as a payment you added. Both are held back until you answer on Home.`
    : `${asking.length} bills may already be recorded as payments you added. Both of each are held back until you answer on Home.`);

  return { spendableIds, spendableMinor, lines, add, commitments, limitations, postings, reservedExpenses, expectedIncomeMinor, pendingInMinor, debtOutflows, heldForCard, balances, reminded: new Set(reminders.map((p) => p.accountId)) };
}

/** With no payday set, Safe to spend always looks at least this far ahead. */
const MIN_DAYS_AHEAD = 14;

/** One billing cycle plus the days to pay it. A card purchase still unpaid after this is carried debt, held back by its minimum. */
const CARD_PURCHASE_DAYS = 55;

/**
 * Purchases on a card that no statement has billed yet: the money is spent, though it is still in checking.
 * Never more than the card owes beyond its last statement and what is already held back for it. Payments pay
 * the oldest debt first, so an old carried balance is not mistaken for new purchases.
 */
function recentCardPurchases(state: SafeToSpendInput['state'], card: Account, r: ReturnType<typeof cashReserves>, today: ISODate, end: ISODate, leadDays: number): number {
  const billed = statementsFor(card.id, state.statements).find((s) => s.statementDate <= today);
  // A closed statement covers posted activity through its date. Pending charges are still unbilled.
  const since = billed ? addDays(billed.statementDate, 1) : addDays(today, -CARD_PURCHASE_DAYS);
  let recent = 0;
  let notInBalance = 0;
  const pendingExpenses: typeof r.reservedExpenses = [];
  for (const e of state.entries) {
    if (e.deletedAt || e.status === 'void' || e.kind === 'opening' || e.kind === 'adjustment') continue;
    // Pending holds already commit money, just as they do on checking accounts.
    // Only posted activity is bounded by the statement and forecast dates.
    if (e.status !== 'pending' && (e.date < since || e.date > end)) continue;
    const change = (r.postings.get(e.id) ?? []).reduce((n, p) => (p.ledgerKind === 'account' && p.ledgerId === card.id ? addMinor(n, p.amountMinor) : n), 0);
    const later = e.status === 'pending' || e.date > today;
    // Purchases (and cash taken out) raise what is owed. A refund counts once it is posted; payments are in the balance.
    if (!change || (change > 0 && (e.kind === 'transfer' || later))) continue;
    recent = addMinor(recent, -change);
    if (later) notInBalance = addMinor(notInBalance, -change);
    // Posted expenses already count in budgetProgress. Pending purchases do not.
    if (e.status === 'pending' && e.kind === 'expense' && !e.excludeBudget) {
      for (const line of r.postings.get(e.id) ?? []) {
        if (line.ledgerKind === 'category' && line.amountMinor > 0 && line.currencyCode === card.currencyCode) {
          pendingExpenses.push({ categoryId: line.ledgerId, date: e.date, amountMinor: line.amountMinor });
        }
      }
    }
  }
  if (recent <= 0) return 0;
  const owed = addMinor(notInBalance, -(r.balances.get(card.id) ?? 0));
  const onStatement = billed ? statementProgress(billed, state, today, leadDays).remainingMinor : 0;
  const reserve = Math.max(0, Math.min(recent, addMinor(owed, -Math.max(onStatement, r.heldForCard.get(card.id) ?? 0))));
  // Credit balances and payments can reduce the actual hold. Offset only cash held here.
  if (reserve && pendingExpenses.length) {
    const total = sumMinor(pendingExpenses.map(p => p.amountMinor));
    if (reserve >= total) {
      for (const expense of pendingExpenses) r.reservedExpenses.push(expense);
    } else {
      // Allocate partial holds proportionally. Stable date and category ordering
      // breaks equal remainder ties the same way on every device.
      pendingExpenses.sort((a, b) => {
        const first = a.date + (a.categoryId ?? '');
        const second = b.date + (b.categoryId ?? '');
        return first < second ? -1 : first > second ? 1 : 0;
      });
      const shares = allocate(reserve, pendingExpenses.map(p => p.amountMinor));
      pendingExpenses.forEach((expense, i) => {
        const amountMinor = shares[i]!;
        if (amountMinor) r.reservedExpenses.push({ ...expense, amountMinor });
      });
    }
  }
  return reserve;
}

export function safeToSpend(input: SafeToSpendInput): SafeToSpend {
  const { state, today, currency } = input;
  const month = periodContaining('month', today, input.prefs);
  const schedule = input.payday && input.payday.frequency !== 'varies' ? input.payday : null;
  const payday = schedule ? nextPayday(schedule, today) : null;
  const ahead = addDays(today, MIN_DAYS_AHEAD);
  const pastMonthEnd = !payday && ahead > month.end;
  const period: Period = payday ? { ...month, end: payday } : pastMonthEnd ? { ...month, end: ahead } : month;
  // What is due after payday, up to the payday after it, is listed but not held back.
  const listUntil = schedule && payday ? nextPayday(schedule, payday) ?? payday : period.end;
  const reserves = cashReserves(input, period.end, listUntil);
  const { spendableIds, spendableMinor, lines, add, commitments, limitations, postings, reservedExpenses, expectedIncomeMinor, pendingInMinor } = reserves;
  const empty = (): SafeToSpend => ({
    currency, asOf: today, period, pastMonthEnd, payday, latePayday: null, cushionMinor: 0, daysLeft: daysLeft(period, today), status: 'none', spendableMinor: 0, lines: [], reservedMinor: 0,
    restOfMonthMinor: 0, perDayMinor: 0, shortfallMinor: 0, commitments: [], expectedIncomeMinor: 0, pendingInMinor: 0, discretionaryBudgetMinor: 0, cautiousRestMinor: 0,
    limitations: [`You have no checking or cash account in ${currency}, so there is no spendable money to measure.`],
  });
  if (!spendableIds.size) return empty();

  for (const a of state.accounts) {
    if (a.isArchived || a.currencyCode !== currency || a.accountType !== 'credit_card') continue;
    const recent = recentCardPurchases(state, a, reserves, today, period.end, input.leadDays);
    if (recent) add('cards', a.name, recent);
    const owed = -(reserves.balances.get(a.id) ?? 0);
    if (owed > recent && !reserves.reminded.has(a.id)) {
      limitations.push(recent
        ? `Only ${a.name}’s recent purchases are held back. No payment for the rest of its balance is recorded before ${period.end}.`
        : `${a.name} has a balance owed, but no payment due before ${period.end} is recorded, so none is held back.`);
    }
  }

  // Budgets. Room left in a budget is not money you owe, so only the part that
  // will almost certainly be spent (essential categories) is held back. Room in
  // other budgets is shown separately as a suggested amount for extras.
  const endsInDays = (end: ISODate) => diffDays(today, end) + 1;
  const monthLeftDays = Math.max(endsInDays(month.end), 1);
  // Before a payday inside this month, only that share of what is left of the month's essentials is held back
  // (rounded up); the pay covers the rest. A payday after the month ends holds back all of it.
  const windowDays = payday ? Math.max(diffDays(today, payday), 1) : monthLeftDays;
  const categoryOf = (id: string | null) => state.categories.find((c) => c.id === id);
  const catName = (id: string | null) => categoryOf(id)?.name ?? 'Category';
  const lookup = spendingLookup(state);
  let discretionaryBudgetMinor = 0;
  // Only effective limits can supersede an overall or child budget. An exhausted
  // budget still applies, unlike one whose first limit starts next month.
  const monthly = input.budgets.filter((b) => !b.rules && b.period === 'monthly'
    && b.currencyCode === currency && budgetAmountFor(b, month) !== null);
  // A custom-date budget counts while it is running, and only the share of what is left that falls in this month.
  const custom = input.budgets.filter((b) => !b.rules && b.period === 'custom' && b.currencyCode === currency && b.startDate && b.endDate && b.startDate <= today && b.endDate >= today
    && budgetAmountFor(b, budgetPeriod(b, today, input.prefs)) !== null);
  const byCategory = [...monthly.filter((b) => b.categoryId), ...custom.filter((b) => b.categoryId)];
  const overall = monthly.filter((b) => !b.categoryId);
  const overallCustom = custom.filter((b) => !b.categoryId);
  const roomFor = (b: Budget, essential: boolean): number => {
    const budgetWindow = budgetPeriod(b, today, input.prefs);
    // Only outflows through the cash cutoff can offset this reserve. Keep the
    // original budget dates for the limit, recurring holds and proration.
    const spendingWindow = throughToday(budgetWindow, period.end);
    const p = budgetProgress(b, state, budgetWindow, lookup(spendingWindow, currency));
    if (!p) return 0;
    const { start, end } = budgetWindow;
    const alreadyReserved = reservedExpenses
      .filter(x => (!b.categoryId || x.categoryId === b.categoryId || (x.categoryId && categoryOf(x.categoryId)?.parentCategoryId === b.categoryId)) && x.date >= start && x.date <= end)
      .reduce((total, x) => addMinor(total, x.amountMinor), 0);
    const room = Math.max(addMinor(p.remainingMinor, -alreadyReserved), 0);
    const budgetDays = b.period === 'monthly' ? monthLeftDays : Math.max(endsInDays(end), 1);
    // Round only once. A shorter payday window rounds up for essentials,
    // while the month-end share of a longer budget still rounds down.
    const untilPayday = essential && windowDays < Math.min(monthLeftDays, budgetDays);
    const days = untilPayday ? windowDays : monthLeftDays;
    if (days >= budgetDays) return room;
    const divisor = BigInt(budgetDays);
    return Number((BigInt(room) * BigInt(days) + (untilPayday ? divisor - 1n : 0n)) / divisor);
  };
  if (byCategory.length) {
    // Every active window contains today. The same purchase draws down
    // each overlapping limit, so use the largest remaining share per category.
    const rooms = new Map<string, number>();
    for (const b of byCategory) {
      if (!b.categoryId) continue;
      const category = categoryOf(b.categoryId);
      const share = roomFor(b, !!category && isEssentialCategory(category));
      rooms.set(b.categoryId, Math.max(rooms.get(b.categoryId) ?? 0, share));
    }
    // Parent limits cover their children. Keep explicit essential needs even under
    // a discretionary parent, subtracting them from the parent's remaining share.
    for (const [id, room] of rooms) {
      const child = categoryOf(id);
      const parent = child?.parentCategoryId;
      if (!parent || !rooms.has(parent)) continue;
      if (isEssentialCategory(child)) rooms.set(parent, Math.max(0, addMinor(rooms.get(parent)!, -room)));
      else rooms.delete(id);
    }
    if (rooms.size < byCategory.length) limitations.push('For overlapping budgets in one category, only the largest remaining share this month counts.');
    for (const [id, room] of rooms) {
      if (room <= 0) continue;
      const c = categoryOf(id);
      if (c && isEssentialCategory(c)) add('budgets', catName(id), room);
      else discretionaryBudgetMinor = addMinor(discretionaryBudgetMinor, room);
    }
    if (overall.length) limitations.push('A budget for all spending is shown on the Budget tab but isn’t used here, because your category budgets already cover it.');
  } else if (overall[0]) {
    // One budget for everything can't be split into needs and extras, so all of its room is held back.
    const room = roomFor(overall[0], true);
    if (room > 0) add('budgets', 'All spending', room);
    limitations.push('Your budget covers all spending at once, so the whole of what is left in it is held back. Budgets by category let essentials be held back and extras be left free.');
  } else {
    limitations.push('You have no monthly budgets, so nothing is held back for everyday spending. Add budgets to make this figure more cautious.');
  }
  if (overallCustom.length && (byCategory.length || overall.length)) limitations.push('A custom-date budget for all spending isn’t included.');
  else if (overallCustom.length) limitations.push('A custom-date budget for all spending isn’t included. Use a budget by category, or a monthly one.');

  if (payday && windowDays < monthLeftDays && lines.some((l) => l.key === 'budgets')) limitations.push(`Essentials are held back only for the days before payday (${windowDays} of the ${monthLeftDays} left this month).`);
  if (payday && payday > month.end) limitations.push(`Payday is after this month ends, so next month’s bills before payday are held back, but next month’s budgets aren’t.`);

  if (pastMonthEnd) limitations.push(`This always looks at least two weeks ahead. Next month’s bills through ${period.end} are held back, but next month’s budgets aren’t.`);

  // A payday that has passed with nothing paid in since: say so, and keep not counting it.
  let latePayday: ISODate | null = null;
  const last = schedule ? lastPayday(schedule, today) : null;
  if (last && diffDays(last, today) <= 10) {
    const paidIn = (from: ISODate, to: ISODate) => state.entries.some((e) => !e.deletedAt && e.kind === 'income' && e.date >= from && e.date <= to
      && (postings.get(e.id) ?? []).some((p) => p.ledgerKind === 'account' && spendableIds.has(p.ledgerId) && p.amountMinor > 0));
    // Only when you usually record your pay, so a ledger without income entries isn't always "late".
    if (!paidIn(addDays(last, -3), today) && paidIn(addDays(last, -75), addDays(last, -4))) {
      latePayday = last;
      limitations.push(`Your pay due ${last} isn’t recorded yet. It isn’t counted until you record it, so today’s money has to last until ${payday ?? period.end}.`);
    }
  }

  if (expectedIncomeMinor) limitations.push('Expected income isn’t counted, because it isn’t guaranteed.');
  if (pendingInMinor) limitations.push('Pending money coming in isn’t counted until it clears.');
  const otherCurrencies = new Set(state.accounts.filter((a) => !a.isArchived && a.currencyCode !== currency).map((a) => a.currencyCode));
  if (otherCurrencies.size) limitations.push(`${[...otherCurrencies].sort().join(', ')} ${otherCurrencies.size === 1 ? 'is' : 'are'} calculated separately and never converted.`);

  const order: ReserveKey[] = ['future', 'pending', 'goals', 'payments', 'cards', 'bills', 'savings', 'budgets'];
  const ordered = order.map((k) => lines.find((l) => l.key === k)).filter((l): l is ReserveLine => !!l && (l.amountMinor > 0 || l.items.length > 0));
  const commitmentsTotal = ordered.reduce((s, l) => addMinor(s, l.amountMinor), 0);
  const beforeCushion = addMinor(spendableMinor, -commitmentsTotal);
  // The cushion is held back last, so a shortfall is always reported before a cushion being used.
  const cushionMinor = Math.max(0, Math.trunc(input.cushionMinor ?? 0));
  if (cushionMinor > 0) ordered.push({ key: 'cushion', label: RESERVE_LABEL.cushion, amountMinor: cushionMinor, items: [] });
  const reservedMinor = addMinor(commitmentsTotal, cushionMinor);
  const restOfMonthMinor = addMinor(spendableMinor, -reservedMinor);
  const left = payday ? Math.max(diffDays(today, payday), 1) : daysLeft(period, today);
  commitments.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.label.localeCompare(b.label)));
  return {
    currency, asOf: today, period, pastMonthEnd, payday, latePayday, cushionMinor, daysLeft: left,
    status: beforeCushion < 0 ? 'short' : restOfMonthMinor < 0 ? 'cushion' : 'ok',
    spendableMinor, lines: ordered, reservedMinor, restOfMonthMinor,
    perDayMinor: restOfMonthMinor > 0 && left > 0 ? Math.floor(restOfMonthMinor / left) : 0,
    shortfallMinor: Math.max(-(beforeCushion < 0 ? beforeCushion : restOfMonthMinor), 0), commitments, expectedIncomeMinor, pendingInMinor, discretionaryBudgetMinor, cautiousRestMinor: addMinor(restOfMonthMinor, -discretionaryBudgetMinor), limitations,
  };
}
