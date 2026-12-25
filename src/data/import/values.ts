import { isISODate, makeDate, type ISODate } from '@/domain/dates';
import { Ask } from './ask';
import { currencyExponent, isSupportedCurrency } from '@/domain/money';

/*
 * Readers for the ways other apps write dates and amounts. Each looks at the
 * whole column first, because one value ("03/04/2026", "1,250") can be read
 * two ways. When the column doesn't settle it the reader asks; it never guesses.
 */

export type DateOrder = 'auto' | 'dmy' | 'mdy';
export type DecimalMark = 'auto' | '.' | ',';

const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const TIME = String.raw`(?:(?:T|,?\s+)(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?(?:\s*([ap])\.?m\.?)?\s*(Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)?)?$`;
const YMD = new RegExp(String.raw`^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})` + TIME, 'i');
const NUMERIC = new RegExp(String.raw`^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})` + TIME, 'i');
const DAY_NAME = String.raw`^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?`;
const DMON = new RegExp(DAY_NAME + String.raw`(\d{1,2})(?:st|nd|rd|th)?[-\s/]+([a-z]{3,9})\.?,?[-\s/]+(\d{4}|\d{2})` + TIME, 'i');
const MOND = new RegExp(DAY_NAME + String.raw`([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})` + TIME, 'i');

type Found =
  | { kind: 'date'; date: ISODate }
  | { kind: 'instant'; ms: number }
  | { kind: 'numeric'; a: number; b: number; year: string };

function real(y: number, m: number, d: number): ISODate | null {
  const iso = makeDate(y, m, d);
  return isISODate(iso) ? iso : null;
}
function fullYear(y: string) {
  return y.length === 4 ? Number(y) : Number(y) + (Number(y) >= 70 ? 1900 : 2000);
}
function monthNumber(s: string) {
  const names = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  const w = s.toLowerCase();
  const i = MONTHS.indexOf(w.slice(0, 3));
  return i >= 0 && (names[i]!.startsWith(w) || w === 'sept') ? i + 1 : 0;
}

function readOne(s: string): Found | null {
  let m = YMD.exec(s);
  if (m) {
    const date = real(Number(m[1]), Number(m[3]), Number(m[4]));
    if (!date) return null;
    // A time marked UTC is a moment; the day it fell on depends on where you were.
    if (m[5] && m[9] && /^(z|utc|gmt|[+-]00(:?00)?)$/i.test(m[9])) {
      const hour = m[8] ? Number(m[5]) % 12 + (m[8].toLowerCase() === 'p' ? 12 : 0) : Number(m[5]);
      return { kind: 'instant', ms: Date.UTC(Number(m[1]), Number(m[3]) - 1, Number(m[4]), hour, Number(m[6]), Number(m[7] ?? 0)) };
    }
    return { kind: 'date', date };
  }
  m = NUMERIC.exec(s);
  if (m) return { kind: 'numeric', a: Number(m[1]), b: Number(m[3]), year: m[4]! };
  m = DMON.exec(s);
  if (m) {
    const date = real(fullYear(m[3]!), monthNumber(m[2]!), Number(m[1]));
    return date ? { kind: 'date', date } : null;
  }
  m = MOND.exec(s);
  if (m) {
    const date = real(Number(m[3]), monthNumber(m[1]!), Number(m[2]));
    return date ? { kind: 'date', date } : null;
  }
  if (/^(19|20)\d{6}$/.test(s)) {
    const date = real(Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6)));
    return date ? { kind: 'date', date } : null;
  }
  // Unix time in seconds (10 digits) or milliseconds (13 digits).
  if (/^\d{10}(\.\d+)?$/.test(s)) return { kind: 'instant', ms: Math.floor(Number(s)) * 1000 };
  // Nine digits is Apple's own clock, counted from 2001; as Unix time it would be before 2001.
  if (/^\d{9}(\.\d+)?$/.test(s)) return { kind: 'instant', ms: (Math.floor(Number(s)) + 978_307_200) * 1000 };
  if (/^\d{13}$/.test(s)) return { kind: 'instant', ms: Number(s) };
  return null;
}

export const isDateText = (s: string) => !!readOne(s);

export function dateReader(values: string[], order: DateOrder) {
  const found = values.filter(Boolean).map(readOne);
  let instants = 0;
  let midnights = 0;
  let dayFirst = false;
  let monthFirst = false;
  let shortYear = false;
  let differ = false;
  let swappable = false;
  let sample = '';
  const texts = values.filter(Boolean);
  for (const [i,f] of found.entries()) {
    if (f?.kind === 'instant') { instants++; if (f.ms % 86_400_000 === 0) midnights++; }
    if (f?.kind === 'numeric') {
      if (f.year.length === 2) shortYear = true;
      if (f.a > 12) dayFirst = true;
      if (f.b > 12) monthFirst = true;
      if (f.a !== f.b) { if (!swappable && (!differ || (f.a <= 12 && f.b <= 12))) sample = texts[i]!; swappable ||= f.a <= 12 && f.b <= 12; differ = true; }
    }
  }
  // "26-12-24" could also start with the year, so two-digit years are never settled automatically.
  const settled = order !== 'auto' ? order : !differ && !shortYear ? 'dmy' : shortYear || dayFirst === monthFirst ? null : dayFirst ? 'dmy' : 'mdy';
  // Every value exactly midnight UTC means the app stored plain dates, not moments.
  const plain = instants > 0 && instants === midnights;
  return {
    localTime: instants > 0 && !plain,
    read(s: string): ISODate {
      if (!s) throw Error('Missing date.');
      const f = readOne(s);
      const bad = () => Error(`“${s.slice(0, 40)}” isn’t a date this can read.`);
      if (!f) throw bad();
      if (f.kind === 'date') return f.date;
      if (f.kind === 'instant') {
        const d = new Date(f.ms);
        const date = plain ? real(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) : real(d.getFullYear(), d.getMonth() + 1, d.getDate());
        if (!date) throw bad();
        return date;
      }
      if (!settled) {
        const shown = readOne(sample || s) as Extract<Found, { kind: 'numeric' }>;
        const y = fullYear(shown.year);
        const options = [{ order: 'dmy' as const, date: real(y, shown.b, shown.a) }, { order: 'mdy' as const, date: real(y, shown.a, shown.b) }]
          .flatMap(o => o.date ? [{ order: o.order, date: o.date }] : []);
        throw new Ask({ kind: 'dateOrder', sample: sample || s, options }, `“${s.slice(0, 40)}” could be day first or month first. Choose the date order.`);
      }
      const date = settled === 'dmy' ? real(fullYear(f.year), f.b, f.a) : real(fullYear(f.year), f.a, f.b);
      if (!date) throw Error(`“${s.slice(0, 40)}” isn’t a date with the ${settled === 'dmy' ? 'day' : 'month'} first.`);
      return date;
    },
  };
}

const SYMBOLS: Record<string, string> = { '₹': 'INR', '€': 'EUR', '£': 'GBP', '₩': 'KRW', '₫': 'VND', '₦': 'NGN', '₪': 'ILS', '₺': 'TRY', '฿': 'THB', '₱': 'PHP', 'US$': 'USD', 'CA$': 'CAD', 'A$': 'AUD', 'NZ$': 'NZD', 'HK$': 'HKD', 'R$': 'BRL', 'S$': 'SGD',
  '₴': 'UAH', '₽': 'RUB', '₸': 'KZT', '₾': 'GEL', '֏': 'AMD', '₼': 'AZN', '₡': 'CRC', '₲': 'PYG', '₵': 'GHS', 'GH₵': 'GHS', '₮': 'MNT', '₭': 'LAK', '៛': 'KHR', '৳': 'BDT', 'S/': 'PEN', 'ZŁ': 'PLN', 'KČ': 'CZK', FT: 'HUF', AR$: 'ARS', COP$: 'COP', RD$: 'DOP' };
/** Shared by several currencies: they don't say which, but do rule the others out. */
const SHARED: Record<string, string[]> = {
  '$': ['USD','CAD','AUD','NZD','SGD','HKD','TWD','MXN','CLP','ARS','COP','UYU','DOP','CUP','BBD','BMD','BND','BSD','BZD','FJD','GYD','JMD','KYD','LRD','NAD','SBD','SRD','SVC','TTD','XCD'], '¥': ['JPY','CNY'], RS: ['INR','PKR','LKR','NPR','MUR','SCR'], '₨': ['INR','PKR','LKR','NPR','MUR','SCR'], LEI: ['RON','MDL'], KR: ['SEK','NOK','DKK','ISK'], R: ['ZAR'],
};

interface Pieces { negative: boolean; signed: boolean; body: string; currency: string; among?: string[] }
function pieces(raw: string): Pieces {
  let s = raw.replace(/[−–]/g, '-').replace(/[\s\u00a0\u202f\u2009]/g, '').replace(/[’]/g, "'");
  const bad = () => Error(`“${raw.slice(0, 40)}” isn’t an amount this can read.`);
  let negative = false;
  let signed = false;
  const mark = (minus: boolean) => { if (signed) throw bad(); signed = true; negative = minus; };
  const paren = /^\((.*)\)$/.exec(s);
  if (paren) { mark(true); s = paren[1]!; }
  const side = /(.*\d)(cr|dr)\.?$/i.exec(s);
  if (side) { mark(side[2]!.toLowerCase() === 'dr'); s = side[1]!; }
  let currency = '';
  let among: string[] | undefined;
  // The sign and the currency can come in either order, before or after the number.
  for (let i = 0; i < 4; i++) {
    const leading = /^[+-]/.test(s);
    if (leading || /[+-]$/.test(s)) {
      mark((leading ? s[0] : s.at(-1)) === '-');
      s = leading ? s.slice(1) : s.slice(0, -1);
      continue;
    }
    const unit = /^([^\d.,'+-]+\.?)(?=[\d.,+-])/.exec(s)?.[1] ?? /[\d.,]([^\d.,'+-]+\.?)$/.exec(s)?.[1];
    if (!unit) break;
    const u = unit.toUpperCase().replace(/\.$/, '');
    const code = isSupportedCurrency(u) ? u : SYMBOLS[u] ?? '';
    if ((!code && !SHARED[u]) || (code && currency && code !== currency)) throw bad();
    currency ||= code;
    among ??= SHARED[u];
    s = s.startsWith(unit) ? s.slice(unit.length) : s.slice(0, -unit.length);
  }
  if (!/^[\d.,']*\d[\d.,']*$/.test(s)) throw bad();
  return { negative, signed, body: s, currency, among };
}

/** What one number proves about the decimal mark: a mark, nothing, or "unclear". */
function evidence(body: string): DecimalMark | null | 'unclear' {
  const dots = body.split('.').length - 1;
  const commas = body.split(',').length - 1;
  if (!dots && !commas) return null;
  if (dots && commas) return body.lastIndexOf('.') > body.lastIndexOf(',') ? '.' : ',';
  const mark = dots ? '.' : ',';
  if (dots + commas > 1) return mark === '.' ? ',' : '.';
  const [whole = '', rest = ''] = body.split(mark);
  if (rest.length !== 3 || !/^[1-9]\d{0,2}$/.test(whole)) return mark;
  return 'unclear';
}

export const isAmountText = (s: string) => { try { pieces(s); return true; } catch { return false; } };
/** The one currency a code or symbol names, or ''. */
export const currencyOf = (s: string) => { const u = s.toUpperCase(); return isSupportedCurrency(u) ? u : SYMBOLS[u] ?? ''; };

export interface Amount { minor: number; currency: string; signed: boolean }
export function amountReader(values: string[], choice: DecimalMark) {
  const seen = new Set<string>();
  if (choice === 'auto') for (const v of values) {
    if (!v) continue;
    try {
      const e = evidence(pieces(v).body);
      if (e === '.' || e === ',') seen.add(e);
    } catch { /* reported with its record number when it is read */ }
  }
  const settled = choice !== 'auto' ? choice : seen.size === 1 ? [...seen][0]! : null;
  /** The currency written in the amount itself, if any. */
  function currency(raw: string) { return raw ? pieces(raw).currency : ''; }
  function read(raw: string, code: string, inMinor: boolean): Amount {
    const p = pieces(raw);
    if (p.currency && p.currency !== code) throw Error(`“${raw.slice(0, 40)}” is in ${p.currency}, but the account is in ${code}.`);
    if (p.among && !p.among.includes(code)) throw new Ask({ kind: 'currency', sample: raw.slice(0, 40), options: p.among },`“${raw.slice(0, 40)}” isn’t in ${code}, the account’s currency.`);
    const places = inMinor ? 0 : currencyExponent(code);
    let mark = settled;
    if (!mark) {
      const e = evidence(p.body);
      if (e === 'unclear' && places === 3 && p.body.includes('.')) mark = '.';
      else if (e) throw new Ask({ kind: 'decimal', sample: p.body }, `“${raw.slice(0, 40)}” could be read two ways. Choose the decimal mark.`);
      else mark = '.';
    }
    const group = mark === '.' ? ',' : '.';
    const body = p.body.replaceAll("'", '');
    const at = body.lastIndexOf(mark);
    const whole = at < 0 ? body : body.slice(0, at);
    let fraction = at < 0 ? '' : body.slice(at + 1);
    // Groups of three, or the Indian 1,25,000.
    const grouped = whole.includes(group);
    if (!/^\d*$/.test(fraction) || (grouped ? !/^\d{1,3}([.,]\d{2,3})*[.,]\d{3}$/.test(whole) : !/^\d*$/.test(whole)))
      throw Error(`“${raw.slice(0, 40)}” doesn’t fit the decimal mark “${mark}”.`);
    let units = whole.replaceAll(group, '') || '0';
    // 20.149999999999998 is how some databases store 20.15; undo only that noise.
    if (fraction.length >= 10) {
      const exact = Number(`${units}.${fraction}`);
      const near = exact.toFixed(places);
      if (Math.abs(Number(near) - exact) <= 1e-9 * Math.max(1, exact)) [units = '0', fraction = ''] = near.split('.');
    }
    fraction = fraction.replace(/0+$/, '');
    if (fraction.length > places) throw Error(`“${raw.slice(0, 40)}” has too many decimal places for ${inMinor ? 'minor units' : code}.`);
    const n = Number(units + fraction.padEnd(places, '0'));
    if (!Number.isSafeInteger(n)) throw Error('Amount is too large.');
    return { minor: p.negative && n ? -n : n, currency: p.currency, signed: p.signed };
  }
  return { read, currency };
}

export type RowType = 'income' | 'expense' | 'refund' | 'transfer' | 'transferout' | 'transferin' | 'adjustment';
const TYPES: Record<RowType, string[]> = {
  income: ['income','incomes','credit','cr','deposit','inflow','in','moneyin','earning','earnings'],
  expense: ['expense','expenses','exp','debit','dr','withdrawal','withdraw','outflow','out','moneyout','spending','spend','purchase'],
  refund: ['refund'],
  transfer: ['transfer','transfers','accounttransfer'],
  transferout: ['transferout','outgoingtransfer','transferexpense'],
  transferin: ['transferin','incomingtransfer','transferincome'],
  adjustment: ['adjustment','balanceadjustment','openingbalance','initialbalance','startingbalance'],
};
export function knownType(raw: string): RowType | undefined {
  const key = raw.toLowerCase().replace(/[^a-z]/g, '');
  return (Object.keys(TYPES) as RowType[]).find(t => TYPES[t].includes(key));
}
