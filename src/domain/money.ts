/**
 * Money is always an integer count of a currency's minor unit (cents, paise,
 * yen, fils...) plus an ISO 4217 code. Floating-point values are never
 * persisted or used for arithmetic; decimal strings are built with string
 * maths so formatting is exact.
 */

/**
 * ISO 4217 currencies by decimal places, without funds and metals. Saved amounts depend on
 * these: never change one, even where a country no longer uses its coins or Intl shows fewer.
 * ANG, BGN and HRK have been replaced, but people still have records in them.
 */
const codes = (list: string, places: number) => list.trim().split(' ').map(c => [c, places] as const);
const CURRENCY_EXPONENTS: Readonly<Record<string, number>> = Object.freeze(Object.fromEntries([
  ...codes(
    'AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CNY COP CRC CUP CVE CZK DKK DOP DZD ' +
    'EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP LKR LRD LSL ' +
    'MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG ' +
    'SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD UYU UZS VED VES WST XCD XCG YER ZAR ZMW ZWG ' +
    'ANG BGN HRK ', 2),
  ...codes('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF', 0),
  ...codes('BHD IQD JOD KWD LYD OMR TND', 3),
]));

export const SUPPORTED_CURRENCIES: readonly string[] = Object.freeze(Object.keys(CURRENCY_EXPONENTS).sort());

class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function isSupportedCurrency(code: unknown): code is string {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(CURRENCY_EXPONENTS, code);
}

export function currencyExponent(code: string): number {
  if (!isSupportedCurrency(code)) throw new MoneyError(`Unsupported currency: ${String(code)}`);
  return CURRENCY_EXPONENTS[code] as number;
}

/** True when v is a whole number that JavaScript can represent exactly. */
export function isMinor(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v);
}

function assertMinor(v: unknown, label = 'amount'): asserts v is number {
  if (!isMinor(v)) throw new MoneyError(`${label} must be a whole number of minor units`);
}

export function addMinor(a: number, b: number): number {
  assertMinor(a);
  assertMinor(b);
  const result = a + b;
  if (!Number.isSafeInteger(result)) throw new MoneyError('Total is too large to represent exactly');
  return result;
}

/** Sum integer amounts, refusing to lose precision. */
export function sumMinor(values: Iterable<number>): number {
  let total = 0;
  for (const v of values) total = addMinor(total, v);
  return total;
}

/** Exact decimal string for a minor-unit amount, e.g. (-1999, 'USD') -> "-19.99". */
export function toDecimalString(minor: number, currency: string): string {
  assertMinor(minor);
  const exp = currencyExponent(currency);
  const digits = String(Math.abs(minor)).padStart(exp + 1, '0');
  const whole = exp ? digits.slice(0, -exp) : digits;
  const frac = exp ? digits.slice(-exp) : '';
  return (minor < 0 ? '-' : '') + whole + (exp ? `.${frac}` : '');
}

export type ParseMoneyError = 'empty' | 'invalid' | 'negative' | 'too_many_decimals' | 'too_large';
export type ParseMoneyResult = { ok: true; minor: number } | { ok: false; error: ParseMoneyError };

function separators(locale?: string): { decimal: string; group: string } {
  try {
    const parts = new Intl.NumberFormat(locale).formatToParts(12345.6);
    return {
      decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.',
      group: parts.find((p) => p.type === 'group')?.value ?? ',',
    };
  } catch {
    return { decimal: '.', group: ',' };
  }
}

// Indian grouping: the last three digits, then pairs (1,23,456), as en-IN formats them.
const LAKH = /^\d{1,2}(,\d{2})*,\d{3}$/;

function usesIndianGrouping(locale?: string): boolean {
  try {
    return new Intl.NumberFormat(locale).format(123456) === '1,23,456';
  } catch {
    return false;
  }
}

function matchesCurrency(mark: string, currency: string, locale?: string): boolean {
  if (mark.toUpperCase() === currency || (currency === 'USD' && mark === 'US$')) return true;
  for (const region of [locale, 'en-US']) {
    for (const currencyDisplay of ['symbol', 'narrowSymbol'] as const) {
      try {
        const formatter = new Intl.NumberFormat(region, { style: 'currency', currency, currencyDisplay });
        const symbol = formatter.formatToParts(1).find(part => part.type === 'currency')?.value;
        if (symbol && symbol.normalize('NFKC') === mark.normalize('NFKC')) return true;
      } catch {
        // An invalid device locale still permits the standard fallback.
        break;
      }
    }
  }
  return false;
}

/**
 * Parse what a person typed into an exact minor-unit amount. Accepts the
 * locale's separators and the common alternative ("12,50" in an en-US
 * locale reads as 12.50 because a group separator is never followed by two
 * digits). Rejects more decimals than the currency allows instead of
 * silently rounding.
 */
export function parseMoneyInput(input: string, currency: string, locale?: string): ParseMoneyResult {
  const exp = currencyExponent(currency);
  const raw = String(input ?? '').replace(/[\u061c\u200e\u200f]/g, '').trim();
  if (!raw) return { ok: false, error: 'empty' };
  if (/[-−]/.test(raw)) return { ok: false, error: 'negative' };
  const match = /^([^\d.,]*(?:\.\s+)?)([\d.,][\d., '\u2019\u00a0\u202f]*)(\D*)$/u.exec(raw);
  if (!match) return { ok: false, error: 'invalid' };
  const prefix = match[1]!.trim();
  const suffix = match[3]!.trim();
  const s = match[2]!.trim().replace(/[\u00a0\u202f]/g, ' ').replace(/’/g, "'");
  if (!/\d/.test(s) || (prefix && suffix) || ((prefix || suffix) && !matchesCurrency(prefix || suffix, currency, locale))) {
    return { ok: false, error: 'invalid' };
  }

  const { decimal } = separators(locale);
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let decimalSep: string | null = null;
  if (lastDot >= 0 && lastComma >= 0) {
    decimalSep = lastDot > lastComma ? '.' : ',';
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ',';
    const count = s.split(sep).length - 1;
    const tail = s.length - s.lastIndexOf(sep) - 1;
    if (sep === decimal) decimalSep = count === 1 ? sep : null;
    else decimalSep = count === 1 && tail !== 3 ? sep : null;
  }

  let whole = s;
  let frac = '';
  if (decimalSep) {
    const i = s.lastIndexOf(decimalSep);
    whole = s.slice(0, i);
    frac = s.slice(i + 1);
    if (!/^\d*$/.test(frac)) return { ok: false, error: 'invalid' };
  }
  // Check grouping before removing separators, including spaces in pasted amounts.
  if (!/^\d*$/.test(whole)) {
    const group = whole.match(/[^\d]/)?.[0];
    const lakh = whole.split(',').length > 2 && LAKH.test(whole) && (currency === 'INR' || usesIndianGrouping(locale));
    if (!group || group === decimalSep || (!/^\d{1,3}([., '])\d{3}(?:\1\d{3})*$/.test(whole) && !lakh)) {
      return { ok: false, error: 'invalid' };
    }
    whole = whole.split(group).join('');
  }
  if (frac.length > exp) return { ok: false, error: 'too_many_decimals' };

  const digits = (whole.replace(/^0+(?=\d)/, '') || '0') + frac.padEnd(exp, '0');
  if (digits.replace(/^0+/, '').length > 15) return { ok: false, error: 'too_large' };
  const minor = Number(digits);
  if (!Number.isSafeInteger(minor)) return { ok: false, error: 'too_large' };
  return { ok: true, minor };
}

export function parseMoneyMessage(error: ParseMoneyError, currency: string): string {
  const exp = CURRENCY_EXPONENTS[currency] ?? 2;
  switch (error) {
    case 'empty': return 'Enter an amount.';
    case 'negative': return 'Enter the amount without a minus sign.';
    case 'too_many_decimals':
      return exp === 0 ? `${currency} amounts have no decimal places.` : `${currency} allows ${exp} decimal place${exp === 1 ? '' : 's'}.`;
    case 'too_large': return 'That amount is too large.';
    default: return 'Enter a number, like 12.50.';
  }
}

const formatters = new Map<string, Intl.NumberFormat>();

export interface FormatOptions {
  signDisplay?: 'auto' | 'always' | 'exceptZero' | 'never';
  /** Drop the minor units (for chart axes and compact summaries). */
  minDigits?: number;
  whole?: boolean;
  compact?: boolean;
}

export function formatMoney(minor: number, currency: string, locale?: string, opts: FormatOptions = {}): string {
  const exp = currencyExponent(currency);
  const digits = opts.whole || opts.compact ? 0 : exp;
  const key = [locale ?? '', currency, opts.signDisplay ?? 'auto', digits, opts.minDigits, opts.compact ? 'c' : ''].join('|');
  let nf = formatters.get(key);
  if (!nf) {
    nf = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: opts.compact ? 0 : Math.min(digits,opts.minDigits ?? digits),
      maximumFractionDigits: opts.compact ? 1 : digits,
      signDisplay: opts.signDisplay ?? 'auto',
      ...(opts.compact ? { notation: 'compact' as const } : {}),
    });
    formatters.set(key, nf);
  }
  // Intl accepts exact decimal strings; older engines coerce to a double,
  // which is still exact for every amount below 2^53 minor units.
  const value = toDecimalString(minor, currency) as unknown as number;
  // A true minus sign (−), as typeset numbers use, not the shorter hyphen Intl gives in most locales, so
  // every negative amount looks the same as the ones written with − by hand.
  return nf.format(value).replace('-', '\u2212');
}

/** Decimal string for an input field (no grouping), e.g. 125050 -> "1250.50". */
export function toInputString(minor: number, currency: string): string {
  return toDecimalString(minor, currency);
}

/**
 * Divide an amount into integer parts proportional to weights using the
 * largest-remainder method, so the parts always add up to the total exactly.
 */
export function allocate(totalMinor: number, weights: readonly number[]): number[] {
  assertMinor(totalMinor, 'total');
  if (!weights.length) throw new MoneyError('Nothing to allocate between');
  if (weights.some(w => !Number.isFinite(w) || w < 0) || weights.every(w => w === 0)) {
    throw new MoneyError('Weights must be finite, non-negative and not all zero');
  }
  // Keep the product and remainder exact even when total * weight exceeds 2^53.
  const units = weights.every(Number.isInteger) ? weights.map(BigInt) : decimalWeights(weights);
  const denominator = units.reduce((sum, w) => sum + w, 0n);
  const total = BigInt(Math.abs(totalMinor));
  const products = units.map(w => total * w);
  const shares = products.map(p => Number(p / denominator));
  const left = Math.abs(totalMinor) - sumMinor(shares);
  if (left) {
    const order = products.map((p, i) => ({ i, remainder: p % denominator }));
    order.sort((a, b) => a.remainder === b.remainder ? a.i - b.i : a.remainder > b.remainder ? -1 : 1);
    for (const { i } of order.slice(0, left)) shares[i] = shares[i]! + 1;
  }
  return shares.map(v => totalMinor < 0 && v ? -v : v);
}

// Put fractional weights on a common decimal scale, including scientific notation.
function decimalWeights(weights: readonly number[]): bigint[] {
  const parts = weights.map(w => {
    const [mantissa, exponent = '0'] = String(w).split('e');
    const [whole, fraction = ''] = mantissa!.split('.');
    return { digits: BigInt(whole! + fraction), power: Number(exponent) - fraction.length };
  });
  const base = parts.reduce((min, p) => Math.min(min, p.power), 0);
  return parts.map(p => p.digits * 10n ** BigInt(p.power - base));
}

/** APR is stored as integer basis points (24.99% -> 2499) to stay exact. */
export function parsePercentToBasisPoints(input: string): number | null {
  const s = String(input ?? '').trim().replace('%', '').replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ''] = s.split('.');
  return Number(w) * 100 + Number(f.padEnd(2, '0'));
}

export function formatBasisPoints(bp: number, locale?: string): string {
  return new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: bp % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(bp / 10000);
}
