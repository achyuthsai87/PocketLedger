import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { safeToSpend, type SafeToSpendInput } from '@/domain/safeToSpend';
import { DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { describePaySchedule, lastPayday, nextPayday, paydaysBetween, payScheduleProblems, readCushions, readPaySchedule, type PaySchedule } from '@/domain/payday';
import type { Budget, RecurringRule } from '@/domain/types';

const monthly = (day: number, weekend: PaySchedule['weekend'] = 'same'): PaySchedule => ({ frequency: 'monthly', days: [day], weekend });

describe('pay schedules', () => {
  it('monthly on one date, the way many companies pay, with 31 meaning the last day', () => {
    expect(nextPayday(monthly(25), '2026-12-10')).toBe('2026-12-25');
    expect(nextPayday(monthly(25), '2026-12-25')).toBe('2027-01-25'); // a payday today has already happened
    expect(nextPayday(monthly(31), '2027-02-03')).toBe('2027-02-28');
    expect(nextPayday(monthly(30), '2027-02-03')).toBe('2027-02-28');
    expect(nextPayday(monthly(1), '2026-12-10')).toBe('2027-01-01');
  });

  it('twice a month, such as the 15th and the last day', () => {
    const s: PaySchedule = { frequency: 'twice_monthly', days: [15, 31] };
    expect(paydaysBetween(s, '2026-12-01', '2027-01-31')).toEqual(['2026-12-15', '2026-12-31', '2027-01-15', '2027-01-31']);
    expect(nextPayday(s, '2026-12-15')).toBe('2026-12-31');
  });

  it('every 2 weeks and every week, counted from any known payday in either direction', () => {
    const s: PaySchedule = { frequency: 'every_2_weeks', anchor: '2027-03-12' }; // a future payday works too
    expect(paydaysBetween(s, '2026-12-01', '2026-12-31')).toEqual(['2026-12-04', '2026-12-18']);
    expect(nextPayday({ frequency: 'weekly', anchor: '2026-12-04' }, '2026-12-10')).toBe('2026-12-11');
  });

  it('moves a weekend payday to the Friday before or the Monday after, when asked', () => {
    // 2027-01-31 is a Sunday.
    expect(nextPayday(monthly(31, 'before'), '2027-01-20')).toBe('2027-01-29');
    expect(nextPayday(monthly(31, 'after'), '2027-01-20')).toBe('2027-02-01');
    expect(nextPayday(monthly(31, 'same'), '2027-01-20')).toBe('2027-01-31');
    // Moved back across a month end: Saturday 2027-05-01 is paid Friday 2027-04-30.
    expect(paydaysBetween(monthly(1, 'before'), '2027-04-20', '2027-05-10')).toEqual(['2027-04-30']);
  });

  it('"it varies" has no payday', () => {
    expect(nextPayday({ frequency: 'varies' }, '2026-12-10')).toBeNull();
    expect(lastPayday({ frequency: 'varies' }, '2026-12-10')).toBeNull();
  });

  it('reads stored schedules strictly: anything damaged means no payday, never a made-up one', () => {
    expect(readPaySchedule({ frequency: 'monthly', days: [25] })).toEqual({ frequency: 'monthly', days: [25], weekend: 'same' });
    expect(readPaySchedule({ frequency: 'monthly', days: [40] })).toBeNull();
    expect(readPaySchedule({ frequency: 'twice_monthly', days: [15, 15] })).toBeNull();
    expect(readPaySchedule({ frequency: 'every_2_weeks', anchor: '2026-02-30' })).toBeNull();
    expect(readPaySchedule({ frequency: 'hourly' })).toBeNull();
    expect(readPaySchedule('monthly')).toBeNull();
    expect(readCushions({ USD: 50_000, INR: -5, usd: 10, EUR: 1.5 })).toEqual({ USD: 50_000 });
  });

  it('says what is missing while a schedule is entered, and describes it in words', () => {
    expect(payScheduleProblems({ frequency: 'every_2_weeks' })).toEqual(['Enter the date of one payday, such as your last one.']);
    expect(payScheduleProblems({ frequency: 'twice_monthly', days: [15, 15] })).toEqual(['Choose two different days.']);
    expect(payScheduleProblems(monthly(25))).toEqual([]);
    expect(describePaySchedule({ frequency: 'twice_monthly', days: [15, 31] }, () => '')).toBe('Twice a month, on the 15th and the last day');
    expect(describePaySchedule(monthly(1), () => '')).toBe('Once a month, on the 1st');
  });
});

let n = 0;
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: `r${++n}`, name: 'Rule', kind: 'expense', amountMinor: 10_000, frequency: 'monthly', startDate: '2026-12-20', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});
const TODAY = '2026-12-10';
function setup() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 300_000);
  return { b, chk };
}
const run = (b: Book, o: Partial<SafeToSpendInput> = {}) => safeToSpend({
  state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, ...o,
});

describe('safe to spend with a payday', () => {
  it('refuses to round an unsafe combined cash balance', () => {
    const b = new Book();
    const cash = b.account('Checking', 'checking', 100);
    b.account('Wallet', 'cash', 1);
    b.state.postings.find(p => p.ledgerId === cash.id)!.amountMinor = Number.MAX_SAFE_INTEGER;
    expect(() => run(b)).toThrow(/too large/);
  });

  it('runs to the next payday: the money only has to last the days before it', () => {
    const { b } = setup();
    const r = run(b, { payday: monthly(20) });
    expect(r.payday).toBe('2026-12-20');
    expect(r.period.end).toBe('2026-12-20');
    expect(r.daysLeft).toBe(10); // Dec 10 to Dec 19
    expect(r.perDayMinor).toBe(30_000);
    const month = run(b);
    expect(month.payday).toBeNull();
    expect(month.daysLeft).toBe(22); // to the end of December, as before
  });

  it('holds back what is due up to and including payday, and only lists what comes after it', () => {
    const { b, chk } = setup();
    const recurring = [
      rule({ accountId: chk.id, name: 'Phone', startDate: '2026-12-15', amountMinor: 4_500 }),
      rule({ accountId: chk.id, name: 'Rent', startDate: '2026-12-20', amountMinor: 100_000 }), // on payday itself
      rule({ accountId: chk.id, name: 'Internet', startDate: '2026-12-28', amountMinor: 6_000 }),
    ];
    const r = run(b, { recurring, payday: monthly(20) });
    expect(r.reservedMinor).toBe(104_500);
    expect(r.restOfMonthMinor).toBe(195_500);
    const after = r.commitments.filter((c) => c.afterPayday).map((c) => c.label);
    expect(after).toContain('Internet');
    expect(r.commitments.find((c) => c.label === 'Internet')?.afterPayday).toBe(true);
    // Without a payday the whole month is held back, as before.
    expect(run(b, { recurring }).reservedMinor).toBe(110_500);
  });

  it('never counts the coming pay, even when it is set up as recurring income', () => {
    const { b, chk } = setup();
    const recurring = [rule({ accountId: chk.id, kind: 'income', name: 'Salary', startDate: '2026-12-20', amountMinor: 400_000 })];
    const r = run(b, { recurring, payday: monthly(20) });
    expect(r.restOfMonthMinor).toBe(300_000);
  });

  it('a payday after the month ends holds back next month’s bills before it', () => {
    const { b, chk } = setup();
    const recurring = [rule({ accountId: chk.id, name: 'Rent', startDate: '2027-01-01', amountMinor: 100_000 })];
    const r = run(b, { recurring, payday: monthly(5) }); // next payday Jan 5
    expect(r.payday).toBe('2027-01-05');
    expect(r.reservedMinor).toBe(100_000);
    expect(r.limitations.some((l) => /after this month ends/.test(l))).toBe(true);
  });

  it('holds back essentials only for the days before a payday inside the month, rounded up', () => {
    const { b } = setup();
    const groceries: Budget = { id: 'b1', categoryId: 'sys-groceries', currencyCode: 'USD', period: 'monthly', amounts: [{ effectiveFrom: '2026-01-01', amountMinor: 22_001 }], createdAt: NOW, updatedAt: NOW };
    const month = run(b, { budgets: [groceries] });
    const paid = run(b, { budgets: [groceries], payday: monthly(20) });
    const share = (r: ReturnType<typeof run>) => r.lines.find((l) => l.key === 'budgets')?.amountMinor ?? 0;
    expect(share(month)).toBe(22_001);
    expect(share(paid)).toBe(Math.ceil((22_001 * 10) / 22));
  });

  it('holds the cushion back last: a shortfall is reported before the cushion is touched', () => {
    const { b, chk } = setup();
    const ok = run(b, { cushionMinor: 50_000 });
    expect(ok.status).toBe('ok');
    expect(ok.restOfMonthMinor).toBe(250_000);
    expect(ok.lines.at(-1)?.key).toBe('cushion');
    const bills = [rule({ accountId: chk.id, startDate: '2026-12-15', amountMinor: 280_000 })];
    const dipping = run(b, { recurring: bills, cushionMinor: 50_000 });
    expect(dipping.status).toBe('cushion');
    expect(dipping.shortfallMinor).toBe(30_000); // how much of the cushion the bills need
    const short = run(b, { recurring: [rule({ accountId: chk.id, startDate: '2026-12-15', amountMinor: 320_000 })], cushionMinor: 50_000 });
    expect(short.status).toBe('short');
    expect(short.shortfallMinor).toBe(20_000); // the cushion isn't part of the shortfall
  });

  it('says when a payday passed with no pay recorded, and still doesn’t count it', () => {
    const { b, chk } = setup();
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 200_000, date: '2026-11-05', categoryId: 'sys-salary' });
    const r = run(b, { payday: monthly(5) }); // Dec 5 has passed with nothing paid in
    expect(r.latePayday).toBe('2026-12-05');
    expect(r.restOfMonthMinor).toBe(500_000); // only money already recorded
    expect(r.limitations.some((l) => /isn’t recorded yet/.test(l))).toBe(true);
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 200_000, date: '2026-12-08', categoryId: 'sys-salary' });
    expect(run(b, { payday: monthly(5) }).latePayday).toBeNull();
  });

  it('"it varies" works like no payday: to the end of the month', () => {
    const { b } = setup();
    const r = run(b, { payday: { frequency: 'varies' } });
    expect(r.payday).toBeNull();
    expect(r.period.end).toBe('2026-12-31');
  });
});

it('rounds the essential share once when a custom budget extends past month end', () => {
  const { b } = setup();
  const groceries: Budget = {
    id: 'winter', categoryId: 'sys-groceries', currencyCode: 'USD', period: 'custom',
    startDate: '2026-12-01', endDate: '2027-01-30',
    amounts: [{ effectiveFrom: '2026-12-01', amountMinor: 10_000 }], createdAt: NOW, updatedAt: NOW,
  };
  const reserve = (payday?: PaySchedule) => run(b, { budgets: [groceries], payday }).reservedMinor;
  expect(reserve()).toBe(4230); // 22 of 52 days, rounded down for the month.
  expect(reserve(monthly(20))).toBe(1924); // 10 of 52 days, rounded up until payday.
});

describe('essential budgets and future purchases', () => {
  const groceries: Budget = {
    id: 'food', categoryId: 'sys-groceries', currencyCode: 'USD', period: 'monthly',
    amounts: [{ effectiveFrom: '2026-12-01', amountMinor: 22_000 }], createdAt: NOW, updatedAt: NOW,
  };

  it.each(['monthly', 'custom'] as const)('ignores purchases after payday in a %s budget', period => {
    const { b, chk } = setup();
    const budget = period === 'monthly' ? groceries : { ...groceries, period, startDate: TODAY, endDate: '2027-01-10' };
    const options = { payday: monthly(20), budgets: [budget] };
    const before = run(b, options);
    b.entry({ type: 'expense', accountId: chk.id, categoryId: 'sys-groceries', amountMinor: 11_000, date: '2026-12-21' });
    expect(run(b, options).reservedMinor).toBe(before.reservedMinor);
  });

  it.each([true, false])('counts payday purchases once while honoring budget exclusion %s', excludeBudget => {
    const { b, chk } = setup();
    b.entry({ type: 'expense', accountId: chk.id, categoryId: 'sys-groceries', amountMinor: 11_000,
      date: '2026-12-20', excludeBudget });
    const result = run(b, { payday: monthly(20), budgets: [groceries] });
    expect(result.reservedMinor).toBe(11_000 + (excludeBudget ? 10_000 : 5_000));
  });
});
