import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { possibleDuplicates, duplicateKey, spendingLeaks } from '@/domain/leaks';
import { subscriptionCandidates, subscriptionSummary } from '@/domain/subscriptions';
import { baseline, whatIf } from '@/domain/whatIf';
import { monthlyReport, reportableMonths } from '@/domain/healthReport';
import type { Budget, RecurringRule } from '@/domain/types';

const PREFS = DEFAULT_PERIOD_PREFS;
const TODAY = '2026-12-10';
let n = 0;
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: `r${++n}`, name: 'Rule', kind: 'expense', amountMinor: 1_000, frequency: 'monthly', startDate: '2026-12-20', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});
const budget = (categoryId: string | null, amountMinor: number): Budget => ({ id: `b${++n}`, categoryId, currencyCode: 'USD', period: 'monthly', amounts: [{ effectiveFrom: '2026-01-01', amountMinor }], createdAt: NOW, updatedAt: NOW });

describe('subscription tracker', () => {
  it('totals flagged expense rules per year and month, skipping paused, ended, other-currency and non-subscription ones', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 100_000);
    const eur = b.account('Euro', 'checking', 100_000, { currencyCode: 'EUR' });
    const rules = [
      rule({ accountId: chk.id, name: 'Netflix', amountMinor: 1_599, isSubscription: true }),
      rule({ accountId: chk.id, name: 'Insurance', amountMinor: 24_000, frequency: 'quarterly', isSubscription: true }),
      rule({ accountId: chk.id, name: 'Domain', amountMinor: 1_200, frequency: 'yearly', isSubscription: true }),
      rule({ accountId: chk.id, name: 'Paused', amountMinor: 999, isSubscription: true, isPaused: true }),
      rule({ accountId: chk.id, name: 'Ended', amountMinor: 999, isSubscription: true, endDate: '2026-11-30' }),
      rule({ accountId: chk.id, name: 'Rent', amountMinor: 90_000 }),
      rule({ accountId: chk.id, name: 'Paycheck', kind: 'income', amountMinor: 5_000, isSubscription: true }),
      rule({ accountId: eur.id, name: 'Spotify EU', amountMinor: 999, isSubscription: true }),
    ];
    const s = subscriptionSummary(rules, b.state.accounts, 'USD', TODAY);
    expect(s.rows.map((r) => r.rule.name)).toEqual(['Insurance', 'Netflix', 'Domain']);
    expect(s.yearlyMinor).toBe(24_000 * 4 + 1_599 * 12 + 1_200);
    expect(s.monthlyMinor).toBe(8_000 + 1_599 + 100);
    expect(s.pausedCount).toBe(2);
  });

  it('suggests merchants charged about monthly at about the same amount, and not ones already tracked or irregular', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const charge = (merchant: string, date: string, amountMinor: number) => b.entry({ type: 'expense', accountId: chk.id, amountMinor, date, categoryId: 'sys-subscriptions', merchant });
    for (const d of ['2026-09-05', '2026-10-05', '2026-11-05']) charge('StreamCo', d, 1_299);
    for (const d of ['2026-09-07', '2026-10-08', '2026-11-06']) charge('Cloud Storage', d, 299);
    for (const d of ['2026-09-05', '2026-10-05', '2026-11-05']) charge('Gym', d, 2_000);      // tracked below
    for (const d of ['2026-09-05', '2026-10-05', '2026-11-05']) charge('Grocer', d, d === '2026-10-05' ? 9_000 : 3_000); // amount varies
    for (const d of ['2026-09-01', '2026-10-20', '2026-11-05']) charge('Irregular', d, 500);   // gaps vary
    charge('Twice', '2026-10-05', 700); charge('Twice', '2026-11-05', 700);                     // only two
    const found = subscriptionCandidates(b.state, [rule({ accountId: chk.id, name: 'gym' })], 'USD', TODAY);
    expect(found.map((c) => c.merchant)).toEqual(['StreamCo', 'Cloud Storage']);
    expect(found[0]).toMatchObject({ amountMinor: 1_299, count: 3, lastDate: '2026-11-05', yearlyMinor: 15_588 });
  });
});

describe('leaks', () => {
  it('flags the same merchant and amount a day apart, but not a week apart or a different amount', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const e = (merchant: string, date: string, amountMinor: number) => b.entry({ type: 'expense', accountId: chk.id, amountMinor, date, categoryId: 'sys-dining', merchant });
    e('Cafe', '2026-12-08', 1_250); e('Cafe', '2026-12-09', 1_250);
    e('Deli', '2026-12-01', 900); e('Deli', '2026-12-08', 900);
    e('Pizza', '2026-12-08', 2_000); e('Pizza', '2026-12-09', 2_100);
    e('Old', '2026-08-01', 500); e('Old', '2026-08-01', 500); // outside the 60-day window
    const d = possibleDuplicates(b.state, 'USD', TODAY);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ merchant: 'Cafe', amountMinor: 1_250, firstDate: '2026-12-08', secondDate: '2026-12-09' });
  });

  it('stops flagging a pair you said are both real, and still counts both', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const e = (date: string) => b.entry({ type: 'expense', accountId: chk.id, amountMinor: 1_250, date, categoryId: 'sys-dining', merchant: 'Cafe' });
    e('2026-12-08'); e('2026-12-08');
    const [d] = possibleDuplicates(b.state, 'USD', TODAY);
    expect(possibleDuplicates(b.state, 'USD', TODAY, [duplicateKey(d!)])).toEqual([]);
    // A third identical charge is a new pair, so it is asked about.
    e('2026-12-09');
    expect(possibleDuplicates(b.state, 'USD', TODAY, [duplicateKey(d!)])).toHaveLength(1);
    expect(spendingLeaks(b.state, [], 'USD', TODAY, PREFS, [duplicateKey(d!)]).duplicates).toHaveLength(1);
  });

  it('adds up interest and fees for the last three months', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 1_500, date: '2026-12-02', categoryId: 'sys-fees' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 700, date: '2026-10-15', categoryId: 'sys-fees' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 4_200, date: '2026-11-15', categoryId: 'sys-interest' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 9_900, date: '2026-08-15', categoryId: 'sys-interest' }); // too old
    const l = spendingLeaks(b.state, [], 'USD', TODAY, PREFS);
    expect(l).toMatchObject({ feesMinor: 2_200, interestMinor: 4_200, months: 3 });
  });
});

function history() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 100_000);
  for (const mo of ['2026-09', '2026-10', '2026-11']) {
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 300_000, date: `${mo}-01`, categoryId: 'sys-salary' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 150_000, date: `${mo}-02`, categoryId: 'sys-housing' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 30_000, date: `${mo}-05`, categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 60_000, date: `${mo}-06`, categoryId: 'sys-shopping' });
  }
  return { b, chk };
}

describe('what-if simulator', () => {
  it('builds the baseline from completed months only', () => {
    const { b, chk } = history();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 777_000, date: '2026-12-03', categoryId: 'sys-shopping' });
    const base = baseline(b.state, 'USD', TODAY, PREFS);
    expect(base).toMatchObject({ months: 3, incomeMinor: 300_000, spendingMinor: 240_000, keptMinor: 60_000 });
    expect(base.categories.map((c) => c.categoryId)).toEqual(['sys-housing', 'sys-shopping', 'sys-dining']);
  });

  it('projects cuts and an income change, and when a target is reached', () => {
    const { b } = history();
    const base = baseline(b.state, 'USD', TODAY, PREFS);
    const r = whatIf({ baseline: base, cuts: [{ categoryId: 'sys-dining', percent: 50 }, { categoryId: 'sys-shopping', percent: 25 }], incomeChangeMinor: 10_000, months: 12, targetMinor: 600_000, startingMinor: 0 });
    expect(r.monthlyKeptBeforeMinor).toBe(60_000);
    expect(r.monthlyChangeMinor).toBe(15_000 + 15_000 + 10_000);
    expect(r.monthlyKeptAfterMinor).toBe(100_000);
    expect(r.extraOverPeriodMinor).toBe(480_000);
    expect(r.savedAfterMinor).toBe(1_200_000);
    expect(r).toMatchObject({ monthsToTarget: 6, monthsToTargetBefore: 10 });
  });

  it('clamps silly percentages, and says "never" when nothing is being kept', () => {
    const { b } = history();
    const base = baseline(b.state, 'USD', TODAY, PREFS);
    expect(whatIf({ baseline: base, cuts: [{ categoryId: 'sys-dining', percent: 500 }, { categoryId: 'sys-dining', percent: -5 }], incomeChangeMinor: 0, months: 1 }).monthlyChangeMinor).toBe(30_000);
    const broke = whatIf({ baseline: { ...base, keptMinor: -5_000 }, cuts: [], incomeChangeMinor: 0, months: 6, targetMinor: 10_000, startingMinor: 2_000 });
    expect(broke).toMatchObject({ monthsToTarget: null, monthsToTargetBefore: null, savedAfterMinor: -28_000 });
    expect(whatIf({ baseline: base, cuts: [], incomeChangeMinor: 0, months: 6, targetMinor: 1_000, startingMinor: 5_000 }).monthsToTarget).toBe(0);
  });

  it('does not change the books', () => {
    const { b } = history();
    const snap = JSON.stringify(b.state);
    whatIf({ baseline: baseline(b.state, 'USD', TODAY, PREFS), cuts: [{ categoryId: 'sys-dining', percent: 10 }], incomeChangeMinor: 1, months: 3 });
    expect(JSON.stringify(b.state)).toBe(snap);
  });
});

describe('monthly report', () => {
  it('compares a month with the one before, lists the biggest categories and counts budgets', () => {
    const { b, chk } = history();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 20_000, date: '2026-11-20', categoryId: 'sys-dining' }); // Nov dining 50000 vs Oct 30000
    const r = monthlyReport(b.state, [budget('sys-dining', 40_000), budget('sys-housing', 160_000), budget('sys-shopping', 70_000)], '2026-11-15', TODAY, 'USD', PREFS);
    expect(r.period.start).toBe('2026-11-01');
    expect(r.partial).toBe(false);
    expect(r.summary).toMatchObject({ income: 300_000, spending: 260_000 });
    expect(r.previous.spending).toBe(240_000);
    expect(r.hasPrevious).toBe(true);
    expect(r.topCategories[0]).toMatchObject({ categoryId: 'sys-housing', amountMinor: 150_000, changeMinor: 0 });
    expect(r.topCategories.find((c) => c.categoryId === 'sys-dining')).toMatchObject({ amountMinor: 50_000, previousMinor: 30_000, changeMinor: 20_000 });
    expect(r.budgets).toEqual({ total: 3, over: 1, near: 2 }); // dining 125% (over); housing 94% and shopping 86% (near, from 80%)
  });

  it('marks the running month partial and lists only months with activity', () => {
    const { b } = history();
    expect(monthlyReport(b.state, [], TODAY, TODAY, 'USD', PREFS).partial).toBe(true);
    expect(reportableMonths(b.state, 'USD', TODAY, PREFS).map((p) => p.start)).toEqual(['2026-11-01', '2026-10-01', '2026-09-01']);
  });
});

describe('what-if with savings you already have', () => {
  it('shortens the time to a goal, and a start at or past the goal means it is already reached', () => {
    const { b } = history();
    const base = baseline(b.state, 'USD', TODAY, PREFS);
    const args = { baseline: base, cuts: [], incomeChangeMinor: 0, months: 12, targetMinor: 600_000 };
    const none = whatIf({ ...args, startingMinor: 0 });
    const some = whatIf({ ...args, startingMinor: 300_000 });
    expect(none.monthsToTarget).toBe(10);
    expect(some.monthsToTarget).toBe(5);
    expect(some.monthsToTarget!).toBeLessThan(none.monthsToTarget!);
    expect(some.savedAfterMinor - none.savedAfterMinor).toBe(300_000);
    expect(whatIf({ ...args, startingMinor: 600_000 }).monthsToTarget).toBe(0);
  });
});
