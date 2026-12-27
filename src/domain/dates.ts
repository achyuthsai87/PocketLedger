/**
 * Calendar dates are ISO strings ("2026-12-12") with no time or zone, so
 * grouping a transaction by day, week or month can never shift because of a
 * time-zone or daylight-saving change. Arithmetic uses a day count derived
 * from the proleptic Gregorian calendar, never Date objects.
 */

export type ISODate = string;

const RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  return m === 2 ? (isLeapYear(y) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export function makeDate(y: number, m: number, d: number): ISODate {
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
}

export function parts(iso: ISODate): { y: number; m: number; d: number } {
  const match = RE.exec(iso);
  if (!match) throw new Error(`Not an ISO date: ${iso}`);
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

export function isISODate(v: unknown): v is ISODate {
  if (typeof v !== 'string') return false;
  const match = RE.exec(v);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  return y >= 1900 && y <= 2999 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

/** Days since 1970-01-01 (Howard Hinnant's days_from_civil). */
export function toDayNumber(iso: ISODate): number {
  const { y: yy, m, d } = parts(iso);
  const y = m <= 2 ? yy - 1 : yy;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function fromDayNumber(n: number): ISODate {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  return makeDate(yoe + era * 400 + (m <= 2 ? 1 : 0), m, d);
}

export function addDays(iso: ISODate, n: number): ISODate {
  return fromDayNumber(toDayNumber(iso) + n);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return toDayNumber(b) - toDayNumber(a);
}

/**
 * Move by whole months, keeping the day of month where possible and clamping
 * to the last day otherwise (Jan 31 + 1 month = Feb 28, or Feb 29 in a leap
 * year). Pass anchorDay to keep a schedule on its original day: a bill due on
 * the 31st returns to the 31st after a short month.
 */
export function addMonths(iso: ISODate, n: number, anchorDay?: number): ISODate {
  const { y, m, d } = parts(iso);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12 + 1;
  return makeDate(ny, nm, Math.min(anchorDay ?? d, daysInMonth(ny, nm)));
}

/** 0 = Sunday ... 6 = Saturday. */
export function dayOfWeek(iso: ISODate): number {
  return (((toDayNumber(iso) + 4) % 7) + 7) % 7;
}

/** Today's calendar date in the given IANA time zone (device zone if omitted). */
export function todayIn(timeZone?: string, now: Date = new Date()): ISODate {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    fmt = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  const p = fmt.formatToParts(now);
  const get = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return makeDate(get('year'), get('month'), get('day'));
}

export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export type PeriodKind = 'day' | 'week' | 'month' | 'year' | 'custom';

/** Inclusive date range. */
export interface Period {
  kind: PeriodKind;
  start: ISODate;
  end: ISODate;
}

export interface PeriodPrefs {
  /** 0 = Sunday, 1 = Monday, 6 = Saturday. */
  weekStartsOn: number;
  /** Day a "month" begins (1-28), e.g. 15 for a mid-month pay cycle. */
  monthStartDay: number;
}

export const DEFAULT_PERIOD_PREFS: PeriodPrefs = { weekStartsOn: 0, monthStartDay: 1 };

export function periodContaining(kind: Exclude<PeriodKind, 'custom'>, anchor: ISODate, prefs: PeriodPrefs = DEFAULT_PERIOD_PREFS): Period {
  const { y, m, d } = parts(anchor);
  switch (kind) {
    case 'day':
      return { kind, start: anchor, end: anchor };
    case 'week': {
      const back = (dayOfWeek(anchor) - prefs.weekStartsOn + 7) % 7;
      const start = addDays(anchor, -back);
      return { kind, start, end: addDays(start, 6) };
    }
    case 'month': {
      const sd = Math.min(Math.max(1, Math.floor(prefs.monthStartDay) || 1), 28);
      const start = d >= sd ? makeDate(y, m, sd) : addMonths(makeDate(y, m, sd), -1);
      return { kind, start, end: addDays(addMonths(start, 1), -1) };
    }
    case 'year':
      return { kind, start: makeDate(y, 1, 1), end: makeDate(y, 12, 31) };
  }
}

export function customPeriod(start: ISODate, end: ISODate): Period {
  return start <= end ? { kind: 'custom', start, end } : { kind: 'custom', start: end, end: start };
}

/** The period before (-1) or after (+1) this one, same kind and length. */
export function shiftPeriod(p: Period, delta: number, prefs: PeriodPrefs = DEFAULT_PERIOD_PREFS): Period {
  if (p.kind === 'custom') {
    const len = diffDays(p.start, p.end) + 1;
    return { kind: 'custom', start: addDays(p.start, len * delta), end: addDays(p.end, len * delta) };
  }
  if (p.kind === 'month') return periodContaining('month', addMonths(p.start, delta), prefs);
  if (p.kind === 'year') return periodContaining('year', addMonths(p.start, 12 * delta), prefs);
  const step = p.kind === 'week' ? 7 : 1;
  return periodContaining(p.kind, addDays(p.start, step * delta), prefs);
}

export function inPeriod(date: ISODate, p: Period): boolean {
  return date >= p.start && date <= p.end;
}

/** The n month periods ending with the one containing `anchor`, oldest first. */
export function lastMonths(n: number, anchor: ISODate, prefs: PeriodPrefs = DEFAULT_PERIOD_PREFS): Period[] {
  const out: Period[] = [];
  let p = periodContaining('month', anchor, prefs);
  for (let i = 0; i < n; i++) {
    out.unshift(p);
    p = shiftPeriod(p, -1, prefs);
  }
  return out;
}

export function nowISO(): string {
  return new Date().toISOString();
}

/** Local wall time belongs to the transaction date, independent of bank clearing and audit timestamps. */
export function isClockTime(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function clockTimeIn(timeZone?: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  }).format(now);
}

export function displayClockTime(time: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' })
    .format(new Date('2000-01-01T' + time + ':00Z'));
}
