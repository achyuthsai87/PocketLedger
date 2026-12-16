import { linesByEntry, transferParts } from './journal';
import { diffDays, periodContaining, type ISODate, type Period, type PeriodPrefs } from './dates';
import { paymentRequired, upcomingPayments } from './debt';
import { budgetPeriod, budgetProgress, daysLeft } from './budgets';
import { allocatedByAccount } from './goals';
import { balancesByAccount } from './ledger';
import { dueOccurrences, upcomingOccurrences } from './recurring';
import { isEssentialCategory } from './planning';
import { ACCOUNT_TYPES, type Account, type Budget, type Goal, type GoalContribution, type LedgerState, type RecurringRule } from './types';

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
 *     recurring bills               (expenses paid from a spendable account)
 *     planned savings               (recurring transfers out to a non-spendable account)
 *     essentials still to buy       (room left in essential-category budgets, net of bills above;
 *                                    room in other budgets is shown, not held back)
 *
 * Never counted: expected income (not guaranteed), pending money coming in,
 * transfers between spendable accounts, expenses charged to a card (the
 * cash leaves when the card is paid). Planned transfers offset matching debt
 * requirements only up to the amount due by each deadline.
 * Each currency is its own calculation.
 */

export type ReserveKey = 'future' | 'pending' | 'goals' | 'payments' | 'bills' | 'savings' | 'budgets';

export const RESERVE_LABEL: Record<ReserveKey, string> = {
  future: 'Upcoming recorded outflows',
  pending: 'Pending, not yet cleared',
  goals: 'Set aside for goals',
  payments: 'Card and loan payments',
  bills: 'Recurring bills',
  savings: 'Planned savings',
  budgets: 'Essentials still to be bought (budgets)',
};

export interface ReserveLine {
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
}

export interface SafeToSpend {
  currency: string;
  asOf: ISODate;
  period: Period;
  daysLeft: number;
  /** none: no checking or cash account in this currency. short: obligations are more than the money available. */
  status: 'none' | 'ok' | 'short';
  spendableMinor: number;
  lines: ReserveLine[];
  reservedMinor: number;
  /** Spendable minus reserved. Negative means a shortfall. */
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
}

const isSpendable = (a: Account) => !a.isArchived && (a.accountType === 'checking' || a.accountType === 'cash');

export function safeToSpend(input: SafeToSpendInput): SafeToSpend {
  const { state, today, currency } = input;
  const period = periodContaining('month', today, input.prefs);
  const spendable = state.accounts.filter((a) => isSpendable(a) && a.currencyCode === currency);
  const spendableIds = new Set(spendable.map((a) => a.id));
  const balances = balancesByAccount(state, { asOf: today });
  const name = new Map(state.accounts.map((a) => [a.id, a.name]));
  const limitations: string[] = [];
  const lines: ReserveLine[] = [];
  const commitments: Commitment[] = [];
  const line = (key: ReserveKey): ReserveLine => {
    let l = lines.find((x) => x.key === key);
    if (!l) { l = { key, label: RESERVE_LABEL[key], amountMinor: 0, items: [] }; lines.push(l); }
    return l;
  };
  const add = (key: ReserveKey, label: string, amountMinor: number | null, date?: ISODate) => {
    const l = line(key);
    l.items.push({ label, date, amountMinor });
    if (amountMinor) l.amountMinor += amountMinor;
  };

  const spendableMinor = spendable.reduce((s, a) => s + (balances.get(a.id) ?? 0), 0);
  const empty = (): SafeToSpend => ({
    currency, asOf: today, period, daysLeft: daysLeft(period, today), status: 'none', spendableMinor: 0, lines: [], reservedMinor: 0,
    restOfMonthMinor: 0, perDayMinor: 0, shortfallMinor: 0, commitments: [], expectedIncomeMinor: 0, pendingInMinor: 0, discretionaryBudgetMinor: 0, cautiousRestMinor: 0,
    limitations: [`You have no checking or cash account in ${currency}, so there is no spendable money to measure.`],
  });
  if (!spendable.length) return empty();

  // Future posted entries are outside today's balance. Reserve cash leaving
  // this period without treating a future paycheck as available.
  const scheduled: { accountId: string; date: ISODate; left: number; statementId?: string | null }[] = [];
  const pendingByStatement = new Map<string, number>();
  const postings = linesByEntry(state.postings);
  // These amounts already reserve cash but are absent from posted budget progress.
  const reservedExpenses: { categoryId?: string | null; date: ISODate; amountMinor: number }[] = [];
  const expenseIds = new Set(state.categories.filter(c => c.type === 'expense').map(c => c.id));
  let pendingInMinor = 0;
  for (const e of state.entries) {
    const future = e.status === 'posted' && e.date > today && e.date <= period.end;
    if (e.deletedAt || (!future && e.status !== 'pending')) continue;
    const entryLines = postings.get(e.id) ?? [];
    const transfer = e.kind === 'transfer' ? transferParts(entryLines) : null;
    let out = 0;
    let incoming = 0;
    for (const p of entryLines) {
      if (p.ledgerKind !== 'account' || !spendableIds.has(p.ledgerId)) continue;
      if (p.amountMinor < 0) out -= p.amountMinor;
      else incoming += p.amountMinor;
    }
    // Both legs must be in this currency's spendable pool. Never net a
    // separate deposit against a withdrawal, even when the amounts match.
    if (transfer && out && incoming) out = Math.max(0, out - incoming);
    else if (!future) pendingInMinor += incoming;
    if (!out) continue;
    if (future) {
      add('future', e.description || e.merchant || 'Recorded outflow', out, e.date);
      if (transfer && transfer.destination.currencyCode === currency) {
        scheduled.push({ accountId: transfer.destination.ledgerId, date: e.date, left: transfer.toAmountMinor, statementId: e.statementId });
      }
      continue;
    }
    add('pending', e.description || e.merchant || 'Pending entry', out, e.date);
    for (const p of entryLines) {
      if (p.ledgerKind === 'category' && expenseIds.has(p.ledgerId) && p.currencyCode === currency && p.amountMinor > 0) {
        reservedExpenses.push({ categoryId: p.ledgerId, date: e.date, amountMinor: p.amountMinor });
      }
    }
    // Only the linked principal overlaps a minimum. Fees stay reserved in full.
    if (e.statementId && transfer && transfer.destination.currencyCode === currency) {
      pendingByStatement.set(e.statementId, (pendingByStatement.get(e.statementId) ?? 0) + transfer.toAmountMinor);
    }
  }

  // Money already labelled for goals, when it sits in a spendable account.
  const alloc = allocatedByAccount(input.goals.filter((g) => g.currencyCode === currency), input.contributions);
  for (const [accountId, amount] of alloc) {
    if (spendableIds.has(accountId) && amount > 0) add('goals', `Goals kept in ${name.get(accountId) ?? 'an account'}`, amount);
  }
  const unlinked = input.goals.filter((g) => g.currencyCode === currency && !g.isArchived && !g.accountId);
  if (unlinked.length) limitations.push(`${unlinked.length === 1 ? 'A goal isn’t' : `${unlinked.length} goals aren’t`} tied to an account, so ${unlinked.length === 1 ? 'its' : 'their'} saved money isn’t held back here. Choose where the money is kept on the goal.`);

  // Recurring items in the window: due or overdue, plus the rest of the period.
  const rules = input.recurring.filter((r) => !r.isPaused);
  const window = [...dueOccurrences(rules, today), ...upcomingOccurrences(rules, today, Math.max(diffDays(today, period.end), 0))]
    .filter((o) => o.date <= period.end);
  let expectedIncomeMinor = 0;
  for (const { rule, date } of window) {
    const from = state.accounts.find((a) => a.id === rule.accountId);
    if (!from || from.currencyCode !== currency) continue;
    const overdue = date < today;
    if (rule.kind === 'income') {
      if (spendableIds.has(rule.accountId)) expectedIncomeMinor += rule.amountMinor;
    } else if (rule.kind === 'expense') {
      if (!spendableIds.has(rule.accountId)) continue; // on a card: counted when the card is paid
      add('bills', rule.name, rule.amountMinor, date);
      commitments.push({ kind: 'bill', label: rule.name, date, amountMinor: rule.amountMinor, overdue, estimated: false, accountId: rule.accountId });
      reservedExpenses.push({ categoryId: rule.categoryId, date, amountMinor: rule.amountMinor });
    } else {
      const to = rule.toAccountId ? state.accounts.find((a) => a.id === rule.toAccountId) : undefined;
      if (!spendableIds.has(rule.accountId) || !to || to.currencyCode !== currency) continue;
      if (spendableIds.has(to.id)) continue; // between your own spendable accounts: nothing leaves
      if (ACCOUNT_TYPES[to.accountType].liability) {
        scheduled.push({ accountId: to.id, date, left: rule.amountMinor });
        add('payments', `${rule.name} (to ${to.name})`, rule.amountMinor, date);
        commitments.push({ kind: ACCOUNT_TYPES[to.accountType].cls === 'credit_card' ? 'card' : 'loan', label: rule.name, date, amountMinor: rule.amountMinor, overdue, estimated: false, accountId: to.id, recurringRuleId: rule.id });
      } else {
        add('savings', `${rule.name} (to ${to.name})`, rule.amountMinor, date);
        commitments.push({ kind: 'saving', label: rule.name, date, amountMinor: rule.amountMinor, overdue, estimated: false, accountId: to.id, recurringRuleId: rule.id });
      }
    }
  }

  // Card and loan payments due before the period ends (overdue ones included).
  const horizon = Math.max(diffDays(today, period.end), 1);
  const reminders = upcomingPayments(state, today, input.leadDays, horizon)
    .filter((p) => p.currency === currency && p.dueDate <= period.end);
  // Use restricted transfers first so a flexible plan can cover a later cycle.
  scheduled.sort((a, b) => Number(!!b.statementId) - Number(!!a.statementId));
  for (const p of reminders) {
    // Keep the balance visible in reminders without treating it as required cash.
    if (!paymentRequired(p)) continue;
    const a = state.accounts.find((x) => x.id === p.accountId);
    const label = `${a?.name ?? 'Account'}${p.label === 'minimum' ? ' (minimum)' : p.label === 'installment' ? ' (installment)' : ''}`;
    const pending = p.statementId ? pendingByStatement.get(p.statementId) ?? 0 : 0;
    let reserve = p.amountMinor === null ? null : Math.max(p.amountMinor - pending, 0);
    // Consume each planned dollar once, earliest deadline first. A later
    // transfer cannot cover an earlier obligation. Reminders remain unpaid.
    let covered = 0;
    for (const plan of scheduled) {
      if (!reserve) break;
      if (plan.accountId !== p.accountId || plan.date > p.dueDate || !plan.left) continue;
      if (plan.statementId && plan.statementId !== p.statementId) continue;
      const used = Math.min(plan.left, reserve);
      plan.left -= used;
      reserve -= used;
      covered += used;
    }
    const remainingLabel = covered ? label + ' after planned transfers' : label;
    if (reserve !== 0) add('payments', pending ? remainingLabel + ' after reserved payment' : remainingLabel, reserve, p.dueDate);
    const amountMinor = p.amountMinor === null ? null : p.amountMinor - covered;
    if (amountMinor !== 0) commitments.push({ kind: a?.accountType === 'credit_card' ? 'card' : 'loan', label: remainingLabel, date: p.dueDate, amountMinor, overdue: p.status === 'overdue', estimated: p.source === 'estimate', accountId: p.accountId });
    if (p.amountMinor === null) limitations.push(`${a?.name ?? 'An account'} has a payment due ${p.dueDate} but no amount is known. Enter a minimum payment so it can be held back.`);
  }
  const balanceOf = (id: string) => balances.get(id) ?? 0;
  for (const a of state.accounts) {
    if (a.isArchived || a.currencyCode !== currency || a.accountType !== 'credit_card' || reminders.some((p) => p.accountId === a.id)) continue;
    if (balanceOf(a.id) < 0) limitations.push(`${a.name} has a balance owed, but no payment due before ${period.end} is recorded, so none is held back.`);
  }

  // Budgets. Room left in a budget is not money you owe, so only the part that
  // will almost certainly be spent (essential categories) is held back. Room in
  // other budgets is shown separately as a suggested amount for extras.
  const endsInDays = (end: ISODate) => diffDays(today, end) + 1;
  const monthLeftDays = Math.max(endsInDays(period.end), 1);
  const categoryOf = (id: string | null) => state.categories.find((c) => c.id === id);
  const catName = (id: string | null) => categoryOf(id)?.name ?? 'Category';
  const progressOf = (b: Budget) => budgetProgress(b, state, budgetPeriod(b, today, input.prefs));
  let discretionaryBudgetMinor = 0;
  const monthly = input.budgets.filter((b) => b.period === 'monthly' && b.currencyCode === currency);
  // A custom-date budget counts while it is running, and only the share of what is left that falls in this month.
  const custom = input.budgets.filter((b) => b.period === 'custom' && b.currencyCode === currency && b.startDate && b.endDate && b.startDate <= today && b.endDate >= today);
  const byCategory = [...monthly.filter((b) => b.categoryId), ...custom.filter((b) => b.categoryId)];
  const overall = monthly.filter((b) => !b.categoryId);
  const overallCustom = custom.filter((b) => !b.categoryId);
  const roomFor = (b: Budget): number => {
    const p = progressOf(b);
    if (!p) return 0;
    const { start, end } = budgetPeriod(b, today, input.prefs);
    const alreadyReserved = reservedExpenses
      .filter(x => (!b.categoryId || x.categoryId === b.categoryId) && x.date >= start && x.date <= end)
      .reduce((total, x) => total + x.amountMinor, 0);
    const room = Math.max(p.remainingMinor - alreadyReserved, 0);
    if (b.period === 'monthly') return room;
    const budgetLeft = Math.max(endsInDays(end), 1);
    return budgetLeft > monthLeftDays ? Math.floor((room * monthLeftDays) / budgetLeft) : room;
  };
  if (byCategory.length) {
    // Every active window contains today. The same purchase draws down
    // each overlapping limit, so use the largest remaining share per category.
    const rooms = new Map<string, number>();
    for (const b of byCategory) {
      if (b.categoryId) rooms.set(b.categoryId, Math.max(rooms.get(b.categoryId) ?? 0, roomFor(b)));
    }
    if (rooms.size < byCategory.length) limitations.push('For overlapping budgets in one category, only the largest remaining share this month counts.');
    for (const [id, room] of rooms) {
      if (room <= 0) continue;
      const c = categoryOf(id);
      if (c && isEssentialCategory(c)) add('budgets', catName(id), room);
      else discretionaryBudgetMinor += room;
    }
    if (overall.length) limitations.push('A budget for all spending is shown on the Budget tab but isn’t used here, because your category budgets already cover it.');
  } else if (overall[0]) {
    // One budget for everything can't be split into needs and extras, so all of its room is held back.
    const room = roomFor(overall[0]);
    if (room > 0) add('budgets', 'All spending', room);
    limitations.push('Your budget covers all spending at once, so the whole of what is left in it is held back. Budgets by category let essentials be held back and extras be left free.');
  } else {
    limitations.push('You have no monthly budgets, so nothing is held back for everyday spending. Add budgets to make this figure more cautious.');
  }
  if (overallCustom.length && (byCategory.length || overall.length)) limitations.push('A custom-date budget for all spending isn’t included.');
  else if (overallCustom.length) limitations.push('A custom-date budget for all spending isn’t included. Use a budget by category, or a monthly one.');

  if (expectedIncomeMinor) limitations.push('Expected income isn’t counted, because it isn’t guaranteed.');
  if (pendingInMinor) limitations.push('Pending money coming in isn’t counted until it clears.');
  const otherCurrencies = new Set(state.accounts.filter((a) => !a.isArchived && a.currencyCode !== currency).map((a) => a.currencyCode));
  if (otherCurrencies.size) limitations.push(`${[...otherCurrencies].sort().join(', ')} ${otherCurrencies.size === 1 ? 'is' : 'are'} calculated separately and never converted.`);

  const order: ReserveKey[] = ['future', 'pending', 'goals', 'payments', 'bills', 'savings', 'budgets'];
  const ordered = order.map((k) => lines.find((l) => l.key === k)).filter((l): l is ReserveLine => !!l && (l.amountMinor > 0 || l.items.length > 0));
  const reservedMinor = ordered.reduce((s, l) => s + l.amountMinor, 0);
  const restOfMonthMinor = spendableMinor - reservedMinor;
  const left = daysLeft(period, today);
  commitments.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.label.localeCompare(b.label)));
  return {
    currency, asOf: today, period, daysLeft: left, status: restOfMonthMinor < 0 ? 'short' : 'ok',
    spendableMinor, lines: ordered, reservedMinor, restOfMonthMinor,
    perDayMinor: restOfMonthMinor > 0 && left > 0 ? Math.floor(restOfMonthMinor / left) : 0,
    shortfallMinor: Math.max(-restOfMonthMinor, 0), commitments, expectedIncomeMinor, pendingInMinor, discretionaryBudgetMinor, cautiousRestMinor: restOfMonthMinor - discretionaryBudgetMinor, limitations,
  };
}
