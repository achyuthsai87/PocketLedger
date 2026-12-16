import { creditLimitOn } from './debt';
import { throughToday } from './analytics';
import { addDays, lastMonths, periodContaining, type ISODate, type PeriodPrefs } from './dates';
import { goalProgress, goalSaved } from './goals';
import { balancesByAccount } from './ledger';
import { dueOccurrences, upcomingOccurrences } from './recurring';
import { categoryTotals, periodSummary } from './reports';
import { safeToSpend, type SafeToSpendInput } from './safeToSpend';
import type { Account, Category, Goal, GoalContribution, LedgerState, RecurringRule } from './types';

/**
 * Planning aids. Everything here reads recorded data and returns numbers;
 * nothing writes to the journal, and every amount is an integer in minor
 * units of one currency.
 */

/* ------------------------------------------------------------------ */
/* Essential spending                                                  */
/* ------------------------------------------------------------------ */

/** Built-in categories treated as essential until the user says otherwise. */
export const DEFAULT_ESSENTIAL_IDS: ReadonlySet<string> = new Set(['sys-groceries', 'sys-housing', 'sys-utilities', 'sys-transport', 'sys-health']);

/** The user's own flag wins; otherwise a built-in default applies; custom categories default to not essential. */
export function isEssentialCategory(c: Pick<Category, 'id' | 'type' | 'isEssential'>): boolean {
  if (c.type !== 'expense') return false;
  return c.isEssential ?? DEFAULT_ESSENTIAL_IDS.has(c.id);
}

/* ------------------------------------------------------------------ */
/* Emergency fund                                                      */
/* ------------------------------------------------------------------ */

export const EMERGENCY_TARGET_MONTHS = [3, 6] as const;
const ESSENTIAL_LOOKBACK = 3;

export interface EmergencyFund {
  currency: string;
  /** Money in savings accounts, minus what is already set aside for goals kept there. */
  savingsMinor: number;
  /** Average essential spending per month over completed months with any recorded spending. */
  essentialMonthlyMinor: number;
  /** How many completed months the average is built from (0 means there is no history yet). */
  monthsOfHistory: number;
  /** Savings divided by monthly essentials; null without history. Rounded down to one decimal. */
  monthsCovered: number | null;
  targets: { months: number; targetMinor: number; missingMinor: number; reached: boolean }[];
  essentialCategoryIds: string[];
}

export function emergencyFund(
  state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'categories'>,
  goals: readonly Goal[], contributions: readonly GoalContribution[],
  currency: string, today: ISODate, prefs: PeriodPrefs,
): EmergencyFund {
  const bal = balancesByAccount(state);
  const savingsIds = new Set<string>();
  let savings = 0;
  for (const a of state.accounts) {
    if (a.isArchived || a.accountType !== 'savings' || a.currencyCode !== currency) continue;
    savingsIds.add(a.id);
    savings += bal.get(a.id) ?? 0;
  }
  // Money already labelled for a goal in a savings account is spoken for.
  for (const g of goals) if (!g.isArchived && g.accountId && savingsIds.has(g.accountId)) savings -= goalSaved(g.id, contributions);
  savings = Math.max(savings, 0);

  const essential = new Set(state.categories.filter(isEssentialCategory).map((c) => c.id));
  const current = periodContaining('month', today, prefs);
  const months = lastMonths(ESSENTIAL_LOOKBACK + 1, today, prefs).filter((p) => p.start < current.start);
  let sum = 0, used = 0;
  for (const p of months) {
    const rows = categoryTotals(state, p, currency, 'expense');
    const essentialThatMonth = rows.reduce((t, r) => t + (essential.has(r.categoryId) ? r.amountMinor : 0), 0);
    // A month with no essential spending recorded (nothing at all, or only dining and the like) says
    // nothing about the cost of living; counting it as zero would pull the average down.
    if (essentialThatMonth <= 0) continue;
    used++;
    sum += essentialThatMonth;
  }
  const monthly = used ? Math.max(Math.round(sum / used), 0) : 0;
  const covered = monthly > 0 ? Math.floor((savings / monthly) * 10) / 10 : null;
  return {
    currency, savingsMinor: savings, essentialMonthlyMinor: monthly, monthsOfHistory: used, monthsCovered: covered,
    targets: EMERGENCY_TARGET_MONTHS.map((m) => {
      const target = monthly * m;
      return { months: m, targetMinor: target, missingMinor: Math.max(target - savings, 0), reached: monthly > 0 && savings >= target };
    }),
    essentialCategoryIds: [...essential],
  };
}

/* ------------------------------------------------------------------ */
/* Sinking funds: goals with a date, saved up a little each month      */
/* ------------------------------------------------------------------ */

export interface SinkingFund {
  goal: Goal;
  savedMinor: number;
  remainingMinor: number;
  /** Estimated monthly amount to reach the target on the date. */
  perMonthMinor: number;
  /** Set aside for it so far this month (negative moves are netted off). */
  thisMonthMinor: number;
  /** Still to set aside this month to stay on the plan. */
  stillThisMonthMinor: number;
  targetDate: ISODate;
}

export function sinkingFunds(goals: readonly Goal[], contributions: readonly GoalContribution[], currency: string, today: ISODate, prefs: PeriodPrefs): { funds: SinkingFund[]; totalPerMonthMinor: number; totalStillMinor: number } {
  const month = periodContaining('month', today, prefs);
  const funds: SinkingFund[] = [];
  for (const g of goals) {
    if (g.isArchived || g.currencyCode !== currency || !g.targetDate) continue;
    const p = goalProgress(g, contributions, today);
    if (p.reached || p.overdue || p.perMonthMinor === null) continue;
    let thisMonth = 0;
    for (const c of contributions) if (c.goalId === g.id && c.date >= month.start && c.date <= month.end) thisMonth += c.amountMinor;
    funds.push({
      goal: g, savedMinor: p.savedMinor, remainingMinor: p.remainingMinor, perMonthMinor: p.perMonthMinor,
      thisMonthMinor: thisMonth, stillThisMonthMinor: Math.max(Math.min(p.perMonthMinor - thisMonth, p.remainingMinor), 0), targetDate: g.targetDate,
    });
  }
  funds.sort((a, b) => (a.targetDate < b.targetDate ? -1 : a.targetDate > b.targetDate ? 1 : a.goal.name.localeCompare(b.goal.name)));
  return { funds, totalPerMonthMinor: funds.reduce((s, f) => s + f.perMonthMinor, 0), totalStillMinor: funds.reduce((s, f) => s + f.stillThisMonthMinor, 0) };
}

/* ------------------------------------------------------------------ */
/* Savings rate history                                                */
/* ------------------------------------------------------------------ */

export interface SavingsRatePoint {
  period: { start: ISODate; end: ISODate };
  incomeMinor: number;
  spendingMinor: number;
  keptMinor: number;
  /** kept ÷ income, or null when no income was recorded that month. */
  rate: number | null;
  /** The month is still going, so its rate will keep changing. */
  partial: boolean;
}

export function savingsRateHistory(state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'categories'>, currency: string, today: ISODate, prefs: PeriodPrefs, count = 12): SavingsRatePoint[] {
  const current = periodContaining('month', today, prefs);
  const out: SavingsRatePoint[] = [];
  for (const p of lastMonths(count, today, prefs)) {
    const s = periodSummary(state, throughToday(p, today), currency);
    if (!s.entryCount && p.start < current.start && !out.length) continue; // skip empty months before the data starts
    out.push({
      period: { start: p.start, end: p.end }, incomeMinor: s.income, spendingMinor: s.spending, keptMinor: s.netCashFlow,
      rate: s.income > 0 ? s.netCashFlow / s.income : null, partial: p.start === current.start,
    });
  }
  return out;
}

export interface SavingsRateSummary {
  /** Completed months counted (the running month never is). */
  months: number;
  incomeMinor: number;
  keptMinor: number;
  /** Total kept ÷ total income over those months: a big-income month counts for more. Null when there was no income at all. */
  weightedRate: number | null;
  /** Plain average of each month's own rate, over the months that had income. Null when none did. */
  averageOfMonthlyRates: number | null;
  /** How many of the counted months had no income (so no rate of their own). */
  monthsWithoutIncome: number;
}

/**
 * Two honest summaries of completed months. The weighted rate is the one to
 * read as "how much of what I earned did I keep"; a month with no income adds
 * its spending to the total kept but has no rate of its own, so it is left
 * out of the plain average only.
 */
export function savingsRateSummary(points: readonly SavingsRatePoint[]): SavingsRateSummary {
  const done = points.filter((p) => !p.partial);
  const income = done.reduce((s, p) => s + p.incomeMinor, 0);
  const kept = done.reduce((s, p) => s + p.keptMinor, 0);
  return {
    months: done.length, incomeMinor: income, keptMinor: kept,
    weightedRate: income > 0 ? kept / income : null,
    averageOfMonthlyRates: averageRate(points),
    monthsWithoutIncome: done.filter((p) => p.incomeMinor <= 0).length,
  };
}

/** Plain average of the monthly rates over completed months that had income. Null when there are none. */
export function averageRate(points: readonly SavingsRatePoint[]): number | null {
  const done = points.filter((p) => !p.partial && p.rate !== null);
  if (!done.length) return null;
  return done.reduce((s, p) => s + (p.rate as number), 0) / done.length;
}

/* ------------------------------------------------------------------ */
/* Payment calendar                                                    */
/* ------------------------------------------------------------------ */

export interface CalendarItem {
  date: ISODate;
  label: string;
  /** Always positive; `direction` says which way the money goes. */
  amountMinor: number | null;
  direction: 'out' | 'in' | 'move';
  overdue: boolean;
  estimated: boolean;
}

export interface CalendarDay { date: ISODate; items: CalendarItem[]; outMinor: number }

/**
 * Overdue and upcoming payments from bills and recurring rules, plus card
 * and loan payments that are due. Card and loan dates only reach the end of
 * the current budgeting month (that is as far as they can be worked out
 * from recorded statements), so they are marked as such.
 */
export function paymentCalendar(input: SafeToSpendInput, days: number): { days: CalendarDay[]; outMinor: number; inMinor: number; unknownCount: number } {
  const { recurring, today, currency, state } = input;
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const items: CalendarItem[] = [];
  const inCurrency = (r: RecurringRule) => accounts.get(r.accountId)?.currencyCode === currency;
  const add = (r: RecurringRule, date: ISODate, overdue: boolean) => {
    if (!inCurrency(r)) return;
    items.push({ date, label: r.name, amountMinor: r.amountMinor, direction: r.kind === 'expense' ? 'out' : r.kind === 'income' ? 'in' : 'move', overdue, estimated: false });
  };
  for (const o of dueOccurrences(recurring, today)) add(o.rule, o.date, o.date < today);
  for (const o of upcomingOccurrences(recurring, today, days)) add(o.rule, o.date, false);

  const horizon = addDays(today, days);
  for (const c of safeToSpend(input).commitments) {
    if ((c.kind !== 'card' && c.kind !== 'loan') || c.recurringRuleId || c.date > horizon) continue;
    items.push({ date: c.date, label: c.label, amountMinor: c.amountMinor, direction: 'out', overdue: c.overdue, estimated: c.estimated });
  }

  const byDate = new Map<ISODate, CalendarItem[]>();
  for (const it of items) byDate.set(it.date, [...(byDate.get(it.date) ?? []), it]);
  const outDays: CalendarDay[] = [...byDate.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, list]) => ({
    date, items: list.sort((a, b) => a.label.localeCompare(b.label)),
    outMinor: list.reduce((s, i) => s + (i.direction === 'out' ? i.amountMinor ?? 0 : 0), 0),
  }));
  return {
    days: outDays,
    outMinor: items.reduce((s, i) => s + (i.direction === 'out' ? i.amountMinor ?? 0 : 0), 0),
    inMinor: items.reduce((s, i) => s + (i.direction === 'in' ? i.amountMinor ?? 0 : 0), 0),
    unknownCount: items.filter((i) => i.amountMinor === null).length,
  };
}

/* ------------------------------------------------------------------ */
/* Before you buy                                                      */
/* ------------------------------------------------------------------ */

export type PayFrom = 'spendable' | 'card' | 'savings';
/** Funding choices for a hypothetical purchase. Pending debits reduce capacity,
 * but pending deposits and card payments cannot be relied on until posted. */
export function purchaseSources(input: SafeToSpendInput) {
  const { state, today, currency, goals, contributions } = input;
  const posted = balancesByAccount(state, { asOf: today });
  const pending = new Set(state.entries.filter(e => e.status === 'pending' && !e.deletedAt && e.date <= today).map(e => e.id));
  const holds = new Map<string, number>();
  for (const p of state.postings) {
    if (p.ledgerKind === 'account' && p.amountMinor < 0 && pending.has(p.entryId)) {
      holds.set(p.ledgerId, (holds.get(p.ledgerId) ?? 0) - p.amountMinor);
    }
  }
  return state.accounts.flatMap(account => {
    const balance = posted.get(account.id);
    if (account.isArchived || account.currencyCode !== currency || balance == null) return [];
    const type = account.accountType;
    if (!['checking', 'cash', 'savings', 'credit_card'].includes(type)) return [];
    const payFrom: PayFrom = type === 'credit_card' ? 'card' : type === 'savings' ? 'savings' : 'spendable';
    const reserved = goals.filter(g => !g.isArchived && g.accountId === account.id && g.currencyCode === currency)
      .reduce((sum, g) => sum + goalSaved(g.id, contributions), 0);
    const limit = payFrom === 'card' ? creditLimitOn(account, today) : 0;
    const available = limit === null ? null : Math.max(0, limit + balance - reserved - (holds.get(account.id) ?? 0));
    return [{ account, payFrom, available }];
  }).sort((a, b) => a.account.sortOrder - b.account.sortOrder);
}

export type BuyVerdict = 'comfortable' | 'tight' | 'over';

export interface BeforeYouBuy {
  currency: string;
  priceMinor: number;
  payFrom: PayFrom;
  verdict: BuyVerdict;
  /** Safe to spend before and after (only changes when paid from checking or cash). */
  beforeMinor: number;
  afterMinor: number;
  /** The price as a share of the days left at the current pace; null when the pace is 0. */
  daysOfPace: number | null;
  /** Emergency-fund months before and after, when paid from savings. */
  monthsBefore: number | null;
  monthsAfter: number | null;
  notes: string[];
}

/** "Tight" means less than a quarter of today's safe-to-spend would remain. */
export const TIGHT_SHARE = 0.25;

export function beforeYouBuy(input: SafeToSpendInput, priceMinor: number, payFrom: PayFrom, fund: EmergencyFund | null, available: number | null = null): BeforeYouBuy {
  const s = safeToSpend(input);
  const before = s.restOfMonthMinor;
  const notes: string[] = [];
  let after = before;
  let monthsBefore: number | null = null, monthsAfter: number | null = null;
  let verdict: BuyVerdict;

  if (payFrom === 'spendable') {
    after = before - priceMinor;
    verdict = after < 0 ? 'over' : after < Math.max(before, 0) * TIGHT_SHARE ? 'tight' : 'comfortable';
    if (s.status === 'none') notes.push('There is no checking or cash account in this currency, so the result is only an estimate.');
  } else if (payFrom === 'card') {
    // The cash leaves later, when the card is paid. Judge it against today's safe amount, since it will have to come out of it.
    verdict = priceMinor > Math.max(before, 0) ? 'over' : before - priceMinor < Math.max(before, 0) * TIGHT_SHARE ? 'tight' : 'comfortable';
    notes.push('Nothing leaves checking today. The amount is added to the card and counts against safe to spend when you pay the card.');
    notes.push('If it isn’t paid in full by the due date, interest may apply.');
  } else {
    monthsBefore = fund?.monthsCovered ?? null;
    const monthly = fund?.essentialMonthlyMinor ?? 0;
    if (fund && monthly > 0) monthsAfter = Math.floor((Math.max(fund.savingsMinor - priceMinor, 0) / monthly) * 10) / 10;
    const target = fund?.targets[0]?.targetMinor ?? 0;
    verdict = fund && priceMinor > fund.savingsMinor ? 'over' : target > 0 && fund && fund.savingsMinor - priceMinor < target ? 'tight' : 'comfortable';
    notes.push('Savings aren’t counted in safe to spend, so that figure doesn’t change.');
    if (!fund || monthly === 0) notes.push('There isn’t enough recorded spending yet to measure the emergency fund.');
  }
  if (available !== null && priceMinor > available) verdict = 'over';
  const perDay = s.perDayMinor;
  return {
    currency: input.currency, priceMinor, payFrom, verdict, beforeMinor: before, afterMinor: after,
    daysOfPace: perDay > 0 ? Math.round((priceMinor / perDay) * 10) / 10 : null, monthsBefore, monthsAfter, notes,
  };
}

/* ------------------------------------------------------------------ */
/* Savings buckets                                                     */
/* ------------------------------------------------------------------ */

export interface Bucket { goal: Goal; savedMinor: number }
export interface AccountBuckets {
  account: Account;
  balanceMinor: number;
  buckets: Bucket[];
  allocatedMinor: number;
  /** Balance minus what is set aside; negative means more is labelled than the account holds. */
  freeMinor: number;
}

/** For each savings, investment or cash account that holds goal money: what is set aside for what, and what is left over. */
export function savingsBuckets(state: Pick<LedgerState, 'accounts' | 'entries' | 'postings'>, goals: readonly Goal[], contributions: readonly GoalContribution[], currency: string): AccountBuckets[] {
  const bal = balancesByAccount(state);
  const out: AccountBuckets[] = [];
  for (const a of state.accounts) {
    if (a.isArchived || a.currencyCode !== currency) continue;
    const buckets = goals
      .filter((g) => !g.isArchived && g.accountId === a.id && g.currencyCode === currency)
      .map((g) => ({ goal: g, savedMinor: goalSaved(g.id, contributions) }))
      .filter((b) => b.savedMinor !== 0)
      .sort((x, y) => y.savedMinor - x.savedMinor);
    if (!buckets.length) continue;
    const allocated = buckets.reduce((s, b) => s + b.savedMinor, 0);
    const balance = bal.get(a.id) ?? 0;
    out.push({ account: a, balanceMinor: balance, buckets, allocatedMinor: allocated, freeMinor: balance - allocated });
  }
  return out;
}
