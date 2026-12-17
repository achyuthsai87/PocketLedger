import { addDays, dayOfWeek, daysInMonth, diffDays, isISODate, makeDate, parts, type ISODate } from './dates';

/**
 * When you're paid. Only the dates matter here: Safe to spend never counts
 * money before it arrives, so a payday only decides how long today's money
 * has to last.
 *
 *   monthly         one date a month (31 means the last day)
 *   twice_monthly   two dates a month, such as the 15th and the last day
 *   every_2_weeks   every 14 days from one payday you know
 *   weekly          every 7 days from one payday you know
 *   varies          no fixed date: Safe to spend runs to the end of the month
 */
export type PayFrequency = 'monthly' | 'twice_monthly' | 'every_2_weeks' | 'weekly' | 'varies';

/** What happens when a payday lands on a Saturday or Sunday. */
export type WeekendRule = 'before' | 'after' | 'same';

export interface PaySchedule {
  frequency: PayFrequency;
  /** monthly: one day; twice_monthly: two days. 1–31; 31 means the last day of the month. */
  days?: number[];
  /** every_2_weeks and weekly: any one payday you know (past or future). */
  anchor?: ISODate;
  weekend?: WeekendRule;
}

export const PAY_FREQUENCY_LABEL: Record<PayFrequency, string> = {
  monthly: 'Once a month',
  twice_monthly: 'Twice a month',
  every_2_weeks: 'Every 2 weeks',
  weekly: 'Every week',
  varies: 'It varies',
};

const FREQUENCIES = Object.keys(PAY_FREQUENCY_LABEL) as PayFrequency[];
const okDay = (d: unknown): d is number => Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 31;

/**
 * A schedule read from storage, a backup or the sheet. Anything incomplete or out of range gives null,
 * so a damaged value can only ever fall back to the end of the month, never to a made-up payday.
 */
export function readPaySchedule(v: unknown): PaySchedule | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const frequency = o.frequency as PayFrequency;
  if (!FREQUENCIES.includes(frequency)) return null;
  const weekend: WeekendRule = o.weekend === 'before' || o.weekend === 'after' ? o.weekend : 'same';
  if (frequency === 'varies') return { frequency };
  if (frequency === 'monthly' || frequency === 'twice_monthly') {
    const days = Array.isArray(o.days) ? o.days.filter(okDay) : [];
    const want = frequency === 'monthly' ? 1 : 2;
    const unique = [...new Set(days)].sort((a, b) => a - b);
    if (unique.length !== want) return null;
    return { frequency, days: unique, weekend };
  }
  if (!isISODate(o.anchor)) return null;
  return { frequency, anchor: o.anchor, weekend };
}

/** Problems with a schedule being entered, in words; empty when it can be saved. */
export function payScheduleProblems(s: PaySchedule): string[] {
  if (s.frequency === 'varies') return [];
  if (s.frequency === 'monthly') return s.days?.length === 1 && okDay(s.days[0]) ? [] : ['Choose the day of the month you’re paid.'];
  if (s.frequency === 'twice_monthly') {
    const d = s.days ?? [];
    if (d.length !== 2 || !d.every(okDay)) return ['Choose both days of the month you’re paid.'];
    return d[0] === d[1] ? ['Choose two different days.'] : [];
  }
  return isISODate(s.anchor) ? [] : ['Enter the date of one payday, such as your last one.'];
}

/** The calendar day in a month for a day number; 31 (or 29, 30 in a short month) means the last day. */
function dayIn(y: number, m: number, d: number): ISODate {
  return makeDate(y, m, Math.min(d, daysInMonth(y, m)));
}

function moveOffWeekend(date: ISODate, rule: WeekendRule): ISODate {
  if (rule === 'same') return date;
  const w = dayOfWeek(date); // 0 Sunday … 6 Saturday
  if (w !== 0 && w !== 6) return date;
  if (rule === 'before') return addDays(date, w === 6 ? -1 : -2);
  return addDays(date, w === 6 ? 2 : 1);
}

/** Scheduled paydays from `from` to `to` (inclusive), in order. Empty for "it varies". */
export function paydaysBetween(s: PaySchedule, from: ISODate, to: ISODate): ISODate[] {
  if (s.frequency === 'varies' || from > to) return [];
  const rule = s.weekend ?? 'same';
  const out = new Set<ISODate>();
  if (s.frequency === 'monthly' || s.frequency === 'twice_monthly') {
    const days = s.days ?? [];
    // A week either side, because moving off a weekend can cross into the next or previous month.
    let { y, m } = parts(addDays(from, -7));
    const last = parts(addDays(to, 7));
    while (y < last.y || (y === last.y && m <= last.m)) {
      for (const d of days) {
        const date = moveOffWeekend(dayIn(y, m, d), rule);
        if (date >= from && date <= to) out.add(date);
      }
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
  } else if (s.anchor) {
    const step = s.frequency === 'weekly' ? 7 : 14;
    // The first scheduled date on or after a week before `from`, counted from the anchor in either direction.
    const start = addDays(from, -7);
    const offset = ((diffDays(s.anchor, start) % step) + step) % step;
    for (let d = offset === 0 ? start : addDays(start, step - offset); d <= addDays(to, 7); d = addDays(d, step)) {
      const date = moveOffWeekend(d, rule);
      if (date >= from && date <= to) out.add(date);
    }
  }
  return [...out].sort();
}

/** The first payday after `today` (a payday that is today has already happened). Null for "it varies". */
export function nextPayday(s: PaySchedule, today: ISODate): ISODate | null {
  return paydaysBetween(s, addDays(today, 1), addDays(today, 62))[0] ?? null;
}

/** The most recent payday on or before `today`, if any within the last two months. */
export function lastPayday(s: PaySchedule, today: ISODate): ISODate | null {
  return paydaysBetween(s, addDays(today, -62), today).pop() ?? null;
}

/** "the 15th and the last day", "Fridays, every 2 weeks". For lists and settings. */
export function describePaySchedule(s: PaySchedule, weekdayName: (d: ISODate) => string): string {
  const ord = (d: number) => (d >= 31 ? 'the last day' : `the ${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`);
  switch (s.frequency) {
    case 'varies': return 'No fixed payday';
    case 'monthly': return `Once a month, on ${ord(s.days?.[0] ?? 1)}`;
    case 'twice_monthly': return `Twice a month, on ${ord(s.days?.[0] ?? 1)} and ${ord(s.days?.[1] ?? 31)}`;
    case 'every_2_weeks': return `Every 2 weeks, on ${weekdayName(s.anchor ?? '2026-01-02')}s`;
    case 'weekly': return `Every week, on ${weekdayName(s.anchor ?? '2026-01-02')}s`;
  }
}

/** Cushions read from storage: whole non-negative minor amounts per currency code; anything else is dropped. */
export function readCushions(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (/^[A-Z]{3}$/.test(k) && Number.isSafeInteger(n) && (n as number) > 0) out[k] = n as number;
  }
  return out;
}
