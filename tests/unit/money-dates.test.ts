import { describe, expect, it } from 'vitest';
import { allocate, currencyExponent, formatMoney, parseMoneyInput, parsePercentToBasisPoints, sumMinor, SUPPORTED_CURRENCIES, toDecimalString, toInputString } from '@/domain/money';
import { clockTimeIn, displayClockTime, isClockTime, addDays, addMonths, dayOfWeek, daysInMonth, fromDayNumber, isISODate, lastMonths, periodContaining, shiftPeriod, toDayNumber, todayIn } from '@/domain/dates';

const ok = (s: string, cur = 'USD', loc = 'en-US') => {
  const r = parseMoneyInput(s, cur, loc);
  return r.ok ? r.minor : r.error;
};

describe('money parsing uses integer minor units and currency precision', () => {
  it('validates pasted currency and grouping before interpreting digits', () => {
    for (const input of ['abc100', 'EUR 100', '100 EUR', '€100', 'CA$100', 'USD100$', '1 2 3', '12’34', '1 234,567', '1,23,456', '1.2 3']) {
      expect(ok(input), input).toBe('invalid');
    }
    expect(ok('usd 100')).toBe(10000);
    expect(ok('1 234,50 €', 'EUR', 'fr-FR')).toBe(123450);
    expect(ok('￥500', 'JPY', 'ja-JP')).toBe(500);
    expect(ok('1,23,456', 'USD', 'en-IN')).toBe(12345600);
  });

  it('parses common inputs exactly', () => {
    expect(ok('12.5')).toBe(1250);
    expect(ok('0.1')).toBe(10);
    expect(ok('0.29')).toBe(29); // 0.29 * 100 is 28.999999999999996 in floating point
    expect(ok('1,234.56')).toBe(123456);
    expect(ok('$1,234')).toBe(123400);
    expect(ok('12,50')).toBe(1250); // comma typed as decimal
    expect(ok('.5')).toBe(50);
    expect(ok('1.234,56', 'EUR', 'de-DE')).toBe(123456);
    expect(ok('1 234,5', 'EUR', 'fr-FR')).toBe(123450);
  });

  it('respects each currency’s decimal places instead of rounding', () => {
    expect(ok('1.234')).toBe('too_many_decimals');
    expect(ok('500', 'JPY')).toBe(500);
    expect(ok('500.5', 'JPY')).toBe('too_many_decimals');
    expect(ok('1.234', 'BHD')).toBe(1234);
    expect(ok('1,234.567', 'KWD')).toBe(1234567);
  });

  it('rejects negatives, junk and impossible sizes', () => {
    expect(ok('-5')).toBe('negative');
    expect(ok('')).toBe('empty');
    expect(ok('abc')).toBe('invalid');
    expect(ok('1,2,3')).toBe('invalid');
    expect(ok('99999999999999999')).toBe('too_large');
  });

  it('refuses letters inside a number instead of dropping them', () => {
    expect(ok('1e3')).toBe('invalid');
    expect(ok('1O0')).toBe('invalid'); // letter O typed for a zero
    expect(ok('10O')).toBe('invalid');
    expect(ok('CHF 12.50', 'CHF')).toBe(1250);
    expect(ok('12.50 EUR', 'EUR', 'en-US')).toBe(1250);
    expect(ok('US$5')).toBe(500);
    expect(ok('12€', 'EUR', 'de-DE')).toBe(1200);
  });

  it('reads Indian lakh grouping and Swiss apostrophes', () => {
    expect(ok('1,23,456', 'INR', 'en-IN')).toBe(12345600);
    expect(ok('₹1,23,456.50', 'INR', 'en-IN')).toBe(12345650);
    expect(ok('12,34,56,789', 'INR', 'en-IN')).toBe(123456789_00);
    expect(ok('1,23,45', 'INR', 'en-IN')).toBe('invalid');
    expect(ok('CHF 1’234.50', 'CHF', 'de-CH')).toBe(123450);
    expect(ok("1'234.50", 'CHF', 'de-CH')).toBe(123450);
  });

  it('formats from exact decimal strings', () => {
    expect(toDecimalString(-1999, 'USD')).toBe('-19.99');
    expect(toDecimalString(5, 'USD')).toBe('0.05');
    expect(toDecimalString(1234, 'BHD')).toBe('1.234');
    expect(toDecimalString(500, 'JPY')).toBe('500');
    expect(formatMoney(123456, 'USD', 'en-US')).toBe('$1,234.56');
    expect(formatMoney(500, 'JPY', 'en-US')).toBe('¥500');
    expect(formatMoney(12345678, 'INR', 'en-IN')).toBe('₹1,23,456.78');
  });

  it('allocates without losing or inventing a single minor unit', () => {
    const parts = allocate(10_000, [1, 1, 1]);
    expect(parts).toEqual([3334, 3333, 3333]);
    expect(sumMinor(parts)).toBe(10_000);
    expect(sumMinor(allocate(-101, [1, 1]))).toBe(-101);
  });

  it('stores APR as whole basis points', () => {
    expect(parsePercentToBasisPoints('24.99')).toBe(2499);
    expect(parsePercentToBasisPoints('12')).toBe(1200);
    expect(parsePercentToBasisPoints('12.345')).toBeNull();
  });
});

describe('calendar dates', () => {
  it('validates real dates including leap days', () => {
    expect(isISODate('2028-02-29')).toBe(true);
    expect(isISODate('2026-02-29')).toBe(false);
    expect(isISODate('2100-02-29')).toBe(false);
    expect(isISODate('2000-02-29')).toBe(true);
    expect(daysInMonth(2024, 2)).toBe(29);
  });

  it('round-trips day numbers and knows weekdays', () => {
    for (const d of ['1970-01-01', '2000-02-29', '2026-12-12', '2099-12-31']) expect(fromDayNumber(toDayNumber(d))).toBe(d);
    expect(dayOfWeek('2026-12-12')).toBe(6); // Saturday
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
  });

  it('clamps month-end dates and can return to an anchor day', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-02-28', 1, 31)).toBe('2026-03-31');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
  });

  it('builds week, month and pay-cycle periods', () => {
    expect(periodContaining('week', '2026-12-12', { weekStartsOn: 0, monthStartDay: 1 })).toMatchObject({ start: '2026-12-06', end: '2026-12-12' });
    expect(periodContaining('week', '2026-12-12', { weekStartsOn: 1, monthStartDay: 1 })).toMatchObject({ start: '2026-12-07', end: '2026-12-13' });
    expect(periodContaining('month', '2026-02-10')).toMatchObject({ start: '2026-02-01', end: '2026-02-28' });
    expect(periodContaining('month', '2026-12-10', { weekStartsOn: 0, monthStartDay: 15 })).toMatchObject({ start: '2026-11-15', end: '2026-12-14' });
    expect(shiftPeriod(periodContaining('month', '2026-01-20'), -1)).toMatchObject({ start: '2025-12-01', end: '2025-12-31' });
    expect(lastMonths(3, '2026-12-12').map((p) => p.start)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
  });

  it('computes “today” in the chosen time zone, not the machine’s', () => {
    const instant = new Date('2026-12-12T03:30:00Z');
    expect(todayIn('America/Denver', instant)).toBe('2026-12-11');
    expect(todayIn('Asia/Kolkata', instant)).toBe('2026-12-12');
    // Across a daylight-saving change the calendar date still advances by one day.
    expect(todayIn('America/Denver', new Date('2026-03-08T12:00:00Z'))).toBe('2026-03-08');
  });
});

describe('currency list', () => {
  it('never changes the decimal places of a currency people already have saved', () => {
    const saved = {2: 'USD EUR GBP INR CAD AUD NZD SGD HKD CHF CNY SEK NOK DKK PLN CZK HUF MXN BRL ZAR AED SAR QAR ILS TRY THB MYR PHP IDR PKR BDT LKR NPR EGP NGN KES TWD', 0: 'JPY KRW VND CLP ISK UGX PYG', 3: 'BHD KWD OMR JOD TND'};
    for (const [places,list] of Object.entries(saved)) for (const c of list.split(' ')) expect([c,currencyExponent(c)]).toEqual([c,Number(places)]);
  });
  it('covers other countries, with ISO decimal places', () => {
    expect(['ARS','COP','PEN','UAH','RON','XOF','IQD'].map(currencyExponent)).toEqual([2,2,2,2,2,0,3]);
  });
  it('writes and reads back every currency exactly', () => {
    for (const c of SUPPORTED_CURRENCIES) {
      expect(c).toMatch(/^[A-Z]{3}$/);
      expect(parseMoneyInput(toInputString(1234567,c),c,'en-US')).toEqual({ ok: true, minor: 1234567 });
      expect(parseMoneyInput(formatMoney(1234567,c,'en-US'),c,'en-US')).toEqual({ ok: true, minor: 1234567 });
      const shown = formatMoney(1234567,c,'en-US').replace(/[^\d.]/g,'').replace(/^\.+/,'');
      expect(shown).toBe(toInputString(1234567,c));
    }
  });
});

it('keeps local transaction times independent of the device zone', () => {
  expect(clockTimeIn('Asia/Kolkata', new Date('2026-01-02T18:30:00Z'))).toBe('00:00');
  expect(displayClockTime('18:16', 'en-US')).toMatch(/6:16\sPM/);
  expect(isClockTime('23:59')).toBe(true);
  for (const value of ['24:00', '12:60', '6:16 PM', null]) expect(isClockTime(value)).toBe(false);
});

describe('exact proportional allocation', () => {
  it('does not invent a unit near the safe integer limit', () => {
    const total = Number.MAX_SAFE_INTEGER - 2;
    for (const sign of [1, -1]) {
      const shares = allocate(sign * total, [3, 3, 3]);
      expect(sumMinor(shares)).toBe(sign * total);
      expect(shares[0]).toBe(shares[2]! + sign);
    }
  });

  it('breaks exact ties consistently when weights are scaled up', () => {
    const total = 200_000_002;
    expect(allocate(total, [100_000_001, 300_000_003])).toEqual([50_000_001, 150_000_001]);
    expect(allocate(total, [1, 3])).toEqual(allocate(total, [1e-7, 3e-7]));
  });

  it('rejects non-finite weights and preserves zero shares', () => {
    expect(() => allocate(5, [1, Infinity])).toThrow();
    expect(allocate(-5, [0, 0.2, 0.3])).toEqual([0, -2, -3]);
  });
});
