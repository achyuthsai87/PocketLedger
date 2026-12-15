import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { allocationByClass, monthlyNeeded, sipProjection, sipSummary } from '@/domain/sip';
import { validateHolding } from '@/domain/holdings';
import type { Holding } from '@/domain/types';

const TODAY = '2026-12-10';
let n = 0;
const holding = (accountId: string, o: Partial<Holding> = {}): Holding => ({
  id: `h${++n}`, accountId, name: 'Index fund', unitsMicro: 1_000_000, costMinor: 50_000, valueMinor: 60_000, valueDate: TODAY, createdAt: '', updatedAt: '', ...o,
});
function setup() {
  const b = new Book();
  const inv = b.account('Brokerage', 'investment', 100_000);
  const eur = b.account('Euro broker', 'investment', 10_000, { currencyCode: 'EUR' });
  const chk = b.account('Checking', 'checking', 10_000);
  return { b, inv, eur, chk };
}

describe('SIP summary', () => {
  it('counts monthly and yearly cost, next date and instalments so far, and skips ended plans and other currencies', () => {
    const { b, inv, eur } = setup();
    const hs = [
      holding(inv.id, { name: 'Monthly', sip: { amountMinor: 10_000, frequency: 'monthly', startDate: '2026-09-15' } }),            // Sep 15, Oct 15, Nov 15 so far; next Dec 15
      holding(inv.id, { name: 'Weekly', sip: { amountMinor: 1_000, frequency: 'weekly', startDate: '2026-12-07' } }),               // Dec 7 so far; next Dec 14
      holding(inv.id, { name: 'Ended', sip: { amountMinor: 5_000, frequency: 'monthly', startDate: '2026-01-01', endDate: '2026-11-30' } }),
      holding(inv.id, { name: 'No plan' }),
      holding(eur.id, { name: 'Euro', sip: { amountMinor: 2_000, frequency: 'monthly', startDate: '2026-12-01' } }),
    ];
    const s = sipSummary(hs, b.state.accounts, 'USD', TODAY);
    expect(s.rows.map((r) => r.holding.name)).toEqual(['Weekly', 'Monthly']); // soonest first
    const monthly = s.rows.find((r) => r.holding.name === 'Monthly')!;
    expect(monthly).toMatchObject({ nextDate: '2026-12-15', instalmentsSoFar: 3, scheduledSoFarMinor: 30_000, yearlyMinor: 120_000, monthlyMinor: 10_000 });
    const weekly = s.rows.find((r) => r.holding.name === 'Weekly')!;
    expect(weekly).toMatchObject({ nextDate: '2026-12-14', instalmentsSoFar: 1, yearlyMinor: 52_000, monthlyMinor: 4_333 });
    expect(s.monthlyMinor).toBe(14_333);
    expect(s.yearlyMinor).toBe(172_000);
    expect(s.endedCount).toBe(1);
  });

  it('a plan starting in the future has nothing scheduled yet and its first date is next', () => {
    const { b, inv } = setup();
    const s = sipSummary([holding(inv.id, { sip: { amountMinor: 7_000, frequency: 'monthly', startDate: '2027-01-05' } })], b.state.accounts, 'USD', TODAY);
    expect(s.rows[0]).toMatchObject({ nextDate: '2027-01-05', instalmentsSoFar: 0, scheduledSoFarMinor: 0 });
  });

  it('a plan whose last date has passed stops showing a next date once it ends', () => {
    const { b, inv } = setup();
    const s = sipSummary([holding(inv.id, { sip: { amountMinor: 7_000, frequency: 'monthly', startDate: '2026-09-01', endDate: '2026-12-10' } })], b.state.accounts, 'USD', TODAY);
    expect(s.rows[0]!.instalmentsSoFar).toBe(4);
    expect(s.rows[0]!.nextDate).toBeNull();
  });
});

describe('allocation', () => {
  it('spreads current value across the types, groups unlabelled holdings and keeps currencies apart', () => {
    const { b, inv, eur } = setup();
    const a = allocationByClass([
      holding(inv.id, { assetClass: 'etf', valueMinor: 60_000 }), holding(inv.id, { assetClass: 'etf', valueMinor: 20_000 }),
      holding(inv.id, { assetClass: 'bond', valueMinor: 20_000 }), holding(inv.id, { valueMinor: 100_000 }), holding(eur.id, { assetClass: 'stock', valueMinor: 999_999 }),
    ], b.state.accounts, 'USD');
    expect(a.totalMinor).toBe(200_000);
    expect(a.slices.map((s) => [s.assetClass, s.valueMinor, s.share])).toEqual([[null, 100_000, 0.5], ['etf', 80_000, 0.4], ['bond', 20_000, 0.1]]);
  });
  it('is empty with no holdings', () => {
    expect(allocationByClass([], [], 'USD')).toEqual({ slices: [], totalMinor: 0 });
  });
});

describe('projection', () => {
  it('adds up exactly with no growth', () => {
    expect(sipProjection({ currentMinor: 100_000, monthlyMinor: 10_000, years: 2, annualReturnPct: 0 })).toEqual({ investedMinor: 340_000, projectedMinor: 340_000, gainMinor: 0, months: 24 });
  });
  it('grows with a positive rate, matching the annuity formula', () => {
    const p = sipProjection({ currentMinor: 0, monthlyMinor: 10_000, years: 10, annualReturnPct: 12 });
    expect(p.investedMinor).toBe(1_200_000);
    // 100.00 a month at 1% a month for 120 months = 100 × (1.01^120 − 1) / 0.01 ≈ 23,003.87
    expect(p.projectedMinor).toBe(2_300_387);
    expect(p.gainMinor).toBe(1_100_387);
  });
  it('compounds what you already have, and can lose money at a negative rate', () => {
    const up = sipProjection({ currentMinor: 100_000, monthlyMinor: 0, years: 1, annualReturnPct: 12 });
    expect(up.projectedMinor).toBe(112_683); // 1000 × 1.01^12
    expect(sipProjection({ currentMinor: 100_000, monthlyMinor: 0, years: 1, annualReturnPct: -12 }).gainMinor).toBeLessThan(0);
  });
  it('clamps absurd inputs instead of overflowing', () => {
    const p = sipProjection({ currentMinor: 0, monthlyMinor: 1_000, years: 9_999, annualReturnPct: 9_999 });
    expect(p.months).toBe(600);
    expect(Number.isSafeInteger(p.projectedMinor)).toBe(true);
    expect(sipProjection({ currentMinor: 5, monthlyMinor: 5, years: 0, annualReturnPct: 5 })).toMatchObject({ months: 0, investedMinor: 5, projectedMinor: 5 });
  });
  it('finds the monthly amount that reaches a target, and 0 when already there', () => {
    const need = monthlyNeeded({ targetMinor: 2_300_387, currentMinor: 0, years: 10, annualReturnPct: 12 });
    expect(need).toBeGreaterThanOrEqual(10_000);
    expect(need).toBeLessThanOrEqual(10_001); // rounded up, never short of the target
    expect(sipProjection({ currentMinor: 0, monthlyMinor: need, years: 10, annualReturnPct: 12 }).projectedMinor).toBeGreaterThanOrEqual(2_300_387);
    expect(monthlyNeeded({ targetMinor: 50_000, currentMinor: 100_000, years: 5, annualReturnPct: 5 })).toBe(0);
    expect(monthlyNeeded({ targetMinor: 120_000, currentMinor: 0, years: 1, annualReturnPct: 0 })).toBe(10_000);
    expect(monthlyNeeded({ targetMinor: 80_000, currentMinor: 20_000, years: 0, annualReturnPct: 5 })).toBe(60_000);
  });
});

describe('holding validation of the new fields', () => {
  const { b, inv } = setup();
  const base = { accountId: inv.id, name: 'Fund', unitsMicro: 1_000_000, costMinor: 1, valueMinor: 1, valueDate: TODAY };
  const v = (o: object) => validateHolding({ ...base, ...o }, b.state.accounts, TODAY);
  it('accepts none, or a complete plan', () => {
    expect(v({})).toEqual({});
    expect(v({ assetClass: 'etf', sip: { amountMinor: 500, frequency: 'weekly', startDate: '2026-12-01', endDate: '2027-12-01' } })).toEqual({});
  });
  it('rejects an unknown type and a broken plan', () => {
    expect(v({ assetClass: 'crypto' })).toHaveProperty('assetClass');
    expect(v({ sip: { amountMinor: 0, frequency: 'monthly', startDate: '2026-12-01' } })).toHaveProperty('sipAmount');
    expect(v({ sip: { amountMinor: 1.5, frequency: 'monthly', startDate: '2026-12-01' } })).toHaveProperty('sipAmount');
    expect(v({ sip: { amountMinor: 100, frequency: 'daily', startDate: '2026-12-01' } })).toHaveProperty('sipFrequency');
    expect(v({ sip: { amountMinor: 100, frequency: 'monthly', startDate: 'soon' } })).toHaveProperty('sipStart');
    expect(v({ sip: { amountMinor: 100, frequency: 'monthly', startDate: '2026-12-01', endDate: '2026-11-01' } })).toHaveProperty('sipEnd');
  });
});
