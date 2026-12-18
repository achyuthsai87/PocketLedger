import { parseMoneyInput, parsePercentToBasisPoints } from './money';
import { addMonths, type ISODate } from './dates';

/**
 * Debt payoff projections. Everything here is an ESTIMATE: it assumes the
 * rate stays the same, interest is charged once a month on the balance
 * (APR ÷ 12) and you pay the same total every month. Real statements will
 * differ a little. Nothing here reads or writes the journal.
 *
 * You pay a fixed monthly total: every debt's minimum plus the extra amount.
 * Each month the minimums go to every debt first and whatever is left over
 * (the extra, plus the minimums of debts already paid off) goes to the
 * priority debt, so a cleared debt's payment "rolls over" to the next one.
 */

export type PayoffStrategy = 'avalanche' | 'snowball' | 'custom';

export const STRATEGY_LABEL: Record<PayoffStrategy, string> = {
  avalanche: 'Avalanche (highest rate first)',
  snowball: 'Snowball (smallest balance first)',
  custom: 'My own order',
};

export interface PayoffDebt {
  id: string;
  name: string;
  /** What is owed now, in minor units (positive). */
  balanceMinor: number;
  /** APR in basis points (24.99% = 2499). */
  aprBp: number;
  /** Fixed minimum, or the cash floor when a balance percentage is given. */
  minimumMinor: number;
  minimumRateBp?: number;
}

export interface PayoffInput {
  debts: readonly PayoffDebt[];
  /** Extra paid each month on top of all the minimums. */
  extraMinor: number;
  strategy: PayoffStrategy;
  /** For 'custom': debt ids in the order to pay them off. Debts not listed go last. */
  order?: readonly string[];
  /** The month the first payment is made in. */
  start: ISODate;
}

export interface PayoffMonth {
  /** 1-based month number. */
  month: number;
  date: ISODate;
  paidMinor: number;
  interestMinor: number;
  /** Total still owed after this month's payments. */
  balanceMinor: number;
  lines: { debtId: string; paymentMinor: number; interestMinor: number; balanceMinor: number }[];
}

export interface PayoffResult {
  months: PayoffMonth[];
  /** Months until every debt is paid; null if they are not paid within the limit. */
  monthsToFree: number | null;
  debtFreeDate: ISODate | null;
  totalInterestMinor: number;
  totalPaidMinor: number;
  /** When each debt reaches zero. */
  payoffs: { debtId: string; month: number; date: ISODate }[];
  /** Debts the plan can never clear because the payment doesn't cover the monthly interest. */
  stuck: string[];
}

/** Stop projecting after 50 years. */
export const MAX_MONTHS = 600;

/** One month's interest on a balance. */
export function monthlyInterest(balanceMinor: number, aprBp: number): number {
  return Number((BigInt(balanceMinor) * BigInt(aprBp) + 60_000n) / 120_000n);
}

function priorityOrder(debts: readonly PayoffDebt[], strategy: PayoffStrategy, order: readonly string[] = []): string[] {
  const ids = debts.map((d) => d.id);
  if (strategy === 'custom') {
    const listed = order.filter((id) => ids.includes(id));
    return [...listed, ...ids.filter((id) => !listed.includes(id))];
  }
  const by = (d: PayoffDebt) => d;
  const sorted = [...debts].map(by).sort((a, b) =>
    strategy === 'avalanche'
      ? b.aprBp - a.aprBp || a.balanceMinor - b.balanceMinor
      : a.balanceMinor - b.balanceMinor || b.aprBp - a.aprBp);
  return sorted.map((d) => d.id);
}

/** No card formula is assumed from a single statement or a usual payment. */
export function parseMinimumRule(rate: string, floor: string, currency: string, locale: string) {
  if (!rate.trim() && !floor.trim()) return undefined;
  const rateBp = parsePercentToBasisPoints(rate);
  const cash = parseMoneyInput(floor, currency, locale);
  if (!rateBp || rateBp > 10000 || !cash.ok || cash.minor <= 0) return null;
  return { rateBp, floor: cash.minor };
}

/** Share of the opening balance, rounded half up in the currency's minor units. */
export function projectedMinimum(balance: number, floor: number, rateBp?: number): number {
  if (!rateBp) return floor;
  const share = Number((BigInt(balance) * BigInt(rateBp) + 5000n) / 10000n);
  return Math.max(floor, share);
}

export function projectPayoff(input: PayoffInput): PayoffResult {
  return simulate(input, false);
}

export function minimumOnly(input: PayoffInput): PayoffResult {
  return simulate({ ...input, extraMinor: 0 }, true);
}

function simulate(input: PayoffInput, minimumsOnly: boolean): PayoffResult {
  const debts = input.debts.filter((d) => d.balanceMinor > 0);
  const priority = priorityOrder(debts, input.strategy, input.order);
  const bal = new Map(debts.map((d) => [d.id, d.balanceMinor]));
  const byId = new Map(debts.map((d) => [d.id, d]));
  const monthlyTotal = debts.reduce((sum, d) => {
    const payment = projectedMinimum(d.balanceMinor, d.minimumMinor, d.minimumRateBp);
    return sum + (d.minimumRateBp ? Math.min(d.balanceMinor + monthlyInterest(d.balanceMinor, d.aprBp), payment) : payment);
  }, 0) + Math.max(input.extraMinor, 0);
  const months: PayoffMonth[] = [];
  const payoffs: PayoffResult['payoffs'] = [];
  let totalInterest = 0;
  let totalPaid = 0;

  for (let m = 1; m <= MAX_MONTHS && [...bal.values()].some((b) => b > 0); m++) {
    const date = addMonths(input.start, m - 1);
    const interest = new Map<string, number>();
    for (const d of debts) {
      const b = bal.get(d.id) ?? 0;
      interest.set(d.id, b > 0 ? monthlyInterest(b, d.aprBp) : 0);
    }
    // Interest first, then minimums, then everything left to the priority debt.
    const owed = new Map(debts.map((d) => [d.id, (bal.get(d.id) ?? 0) + (interest.get(d.id) ?? 0)]));
    const pay = new Map<string, number>(debts.map((d) => [d.id, 0]));
    const minimums = debts.map(d => {
      const opening = bal.get(d.id) ?? 0;
      return Math.min(owed.get(d.id) ?? 0, projectedMinimum(opening, d.minimumMinor, d.minimumRateBp));
    });
    // The comparison pays only each active debt's minimum, with no rollover.
    const required = minimums.reduce((a, b) => a + b, 0);
    // A growing debt can push required payments above a fixed plan.
    // Do not manufacture additional cash to keep the plan running.
    if (!minimumsOnly && required > monthlyTotal) break;
    let pool = minimumsOnly ? required : monthlyTotal;
    for (const [index, d] of debts.entries()) {
      const p = minimums[index]!;
      pay.set(d.id, p);
      pool -= p;
    }
    for (const id of priority) {
      if (pool <= 0) break;
      const room = (owed.get(id) ?? 0) - (pay.get(id) ?? 0);
      if (room <= 0) continue;
      const p = Math.min(room, pool);
      pay.set(id, (pay.get(id) ?? 0) + p);
      pool -= p;
    }
    const lines: PayoffMonth['lines'] = [];
    let paid = 0;
    let int = 0;
    let total = 0;
    for (const d of debts) {
      const before = bal.get(d.id) ?? 0;
      const i = interest.get(d.id) ?? 0;
      const p = pay.get(d.id) ?? 0;
      const after = before + i - p;
      bal.set(d.id, after);
      if (before > 0) lines.push({ debtId: d.id, paymentMinor: p, interestMinor: i, balanceMinor: after });
      if (before > 0 && after <= 0) payoffs.push({ debtId: d.id, month: m, date });
      paid += p; int += i; total += after;
    }
    totalInterest += int;
    totalPaid += paid;
    months.push({ month: m, date, paidMinor: paid, interestMinor: int, balanceMinor: total, lines });
    // Nothing moving: the payment doesn't even cover interest on what's left.
    if (paid === 0 || lines.every(l => l.paymentMinor <= l.interestMinor)) break;
    if (minimumsOnly && lines.some(l => l.balanceMinor > 0 && l.paymentMinor <= l.interestMinor)) break;
  }

  const left = [...bal.entries()].filter(([, b]) => b > 0).map(([id]) => id);
  const done = left.length === 0;
  return {
    months,
    monthsToFree: done ? months.length : null,
    debtFreeDate: done && months.length ? (months[months.length - 1] as PayoffMonth).date : null,
    totalInterestMinor: totalInterest,
    totalPaidMinor: totalPaid,
    payoffs,
    stuck: done ? [] : left.filter((id) => {
      const d = byId.get(id) as PayoffDebt;
      const balance = bal.get(id) ?? 0;
      const available = minimumsOnly ? projectedMinimum(balance, d.minimumMinor, d.minimumRateBp) : monthlyTotal;
      return available <= monthlyInterest(balance, d.aprBp);
    }),
  };
}

export interface PayoffComparison {
  plan: PayoffResult;
  /** Paying only the minimums, no extra. */
  minimumsOnly: PayoffResult;
  interestSavedMinor: number | null;
  monthsSaved: number | null;
}

export function comparePayoff(input: PayoffInput): PayoffComparison {
  const plan = projectPayoff(input);
  const minimumsOnly = minimumOnly(input);
  return {
    plan,
    minimumsOnly,
    interestSavedMinor: plan.monthsToFree !== null && minimumsOnly.monthsToFree !== null ? minimumsOnly.totalInterestMinor - plan.totalInterestMinor : null,
    monthsSaved: plan.monthsToFree !== null && minimumsOnly.monthsToFree !== null ? minimumsOnly.monthsToFree - plan.monthsToFree : null,
  };
}

export function validatePayoffDebt(d: Pick<PayoffDebt, 'aprBp' | 'minimumMinor' | 'balanceMinor'>): string | null {
  if (!Number.isInteger(d.aprBp) || d.aprBp < 0 || d.aprBp > 100_000) return 'Enter a rate from 0 to 1000%.';
  if (!Number.isInteger(d.minimumMinor) || d.minimumMinor <= 0) return 'Enter the minimum payment.';
  return null;
}

/* ------------------------------------------------------------------ */
/* What-if comparisons (all estimates; they never touch records)       */
/* ------------------------------------------------------------------ */

export interface ExtraOutcome {
  extraMinor: number;
  monthsToFree: number | null;
  debtFreeDate: ISODate | null;
  totalInterestMinor: number | null;
  /** Compared with paying no extra; null when either never clears. */
  interestSavedMinor: number | null;
  monthsSaved: number | null;
}

/** The plan's outcome for several extra monthly amounts, plus no extra as the baseline (first row). */
export function extraPaymentOutcomes(input: Omit<PayoffInput, 'extraMinor'>, extras: readonly number[]): ExtraOutcome[] {
  const base = minimumOnly({ ...input, extraMinor: 0 });
  const unique = [...new Set([0, ...extras.filter((e) => e > 0)])].sort((a, b) => a - b);
  return unique.map((extraMinor) => {
    const r = extraMinor === 0 ? base : projectPayoff({ ...input, extraMinor });
    const done = r.monthsToFree !== null;
    const baseDone = base.monthsToFree !== null;
    return {
      extraMinor, monthsToFree: r.monthsToFree, debtFreeDate: r.debtFreeDate, totalInterestMinor: done ? r.totalInterestMinor : null,
      interestSavedMinor: done && baseDone ? base.totalInterestMinor - r.totalInterestMinor : null,
      monthsSaved: done && baseDone ? (base.monthsToFree as number) - (r.monthsToFree as number) : null,
    };
  });
}

export interface StrategyComparison {
  avalanche: PayoffResult;
  snowball: PayoffResult;
  /** Snowball interest minus avalanche interest; positive means avalanche is cheaper. Null if either never clears. */
  interestDifferenceMinor: number | null;
  /** Snowball months minus avalanche months; positive means avalanche is faster overall. */
  monthsDifference: number | null;
  /** Month in which the first debt is cleared, for each strategy (snowball usually clears one sooner). */
  firstClearedMonth: { avalanche: number | null; snowball: number | null };
}

export function compareStrategies(input: Omit<PayoffInput, 'strategy' | 'order'>): StrategyComparison {
  const avalanche = projectPayoff({ ...input, strategy: 'avalanche' });
  const snowball = projectPayoff({ ...input, strategy: 'snowball' });
  const both = avalanche.monthsToFree !== null && snowball.monthsToFree !== null;
  const first = (r: PayoffResult) => (r.payoffs.length ? Math.min(...r.payoffs.map((p) => p.month)) : null);
  return {
    avalanche, snowball,
    interestDifferenceMinor: both ? snowball.totalInterestMinor - avalanche.totalInterestMinor : null,
    monthsDifference: both ? (snowball.monthsToFree as number) - (avalanche.monthsToFree as number) : null,
    firstClearedMonth: { avalanche: first(avalanche), snowball: first(snowball) },
  };
}

export interface FocusOutcome {
  debtId: string;
  /** Month this debt is cleared when it is paid off first. */
  clearedMonth: number | null;
  monthsToFree: number | null;
  totalInterestMinor: number | null;
}

/** "What if I pay this one off first?" for every debt, with the same total monthly payment. */
export function focusOutcomes(input: Omit<PayoffInput, 'strategy' | 'order'>): FocusOutcome[] {
  return input.debts.filter((d) => d.balanceMinor > 0).map((d) => {
    const r = projectPayoff({ ...input, strategy: 'custom', order: [d.id] });
    const done = r.monthsToFree !== null;
    return { debtId: d.id, clearedMonth: r.payoffs.find((p) => p.debtId === d.id)?.month ?? null, monthsToFree: r.monthsToFree, totalInterestMinor: done ? r.totalInterestMinor : null };
  });
}

/** What a debt account needs for the payoff projection: what is owed, its rate and its minimum. */
export interface DebtTerms { id: string; name: string; owedMinor: number; aprBp?: number | null; minimumMinor?: number | null; minimumRateBp?: number | null }

/**
 * Your debts paid as recorded: every minimum, nothing extra. Null when any debt with a balance
 * lacks a rate or a minimum, since a date from guessed terms would mislead.
 */
export function currentPlan(debts: readonly DebtTerms[], start: ISODate, extraMinor = 0): PayoffResult | null {
  const owing = debts.filter((d) => d.owedMinor > 0);
  if (!owing.length || owing.some((d) => d.aprBp == null || !d.minimumMinor)) return null;
  const list: PayoffDebt[] = owing.map((d) => ({ id: d.id, name: d.name, balanceMinor: d.owedMinor, aprBp: d.aprBp as number, minimumMinor: d.minimumMinor as number, minimumRateBp: d.minimumRateBp ?? undefined }));
  if (list.some((d) => validatePayoffDebt(d))) return null;
  return projectPayoff({ debts: list, extraMinor, strategy: 'avalanche', start });
}
