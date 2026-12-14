import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { checkHoldingsIntegrity, holdingsSummary, parseUnits, unitsText, validateHolding } from '@/domain/holdings';
import type { Holding } from '@/domain/types';

const h = (o: Partial<Holding>): Holding => ({ id: 'h', accountId: 'a', name: 'Fund', symbol: null, unitsMicro: 1_000_000, costMinor: 10_000, valueMinor: 12_000, valueDate: '2026-12-01', notes: null, createdAt: '', updatedAt: '', ...o });

describe('units', () => {
  it('parses exactly, up to six decimals, and refuses the rest', () => {
    expect(parseUnits('12.5')).toEqual({ ok: true, micro: 12_500_000 });
    expect(parseUnits('0.000001')).toEqual({ ok: true, micro: 1 });
    expect(parseUnits('1,250')).toEqual({ ok: true, micro: 1_250_000_000 });
    expect(parseUnits('.5')).toEqual({ ok: true, micro: 500_000 });
    for (const bad of ['', '.', '-1', '1e3', '1.1234567', 'abc', '1.2.3', '99999999999999']) expect(parseUnits(bad).ok).toBe(false);
  });
  it('prints without trailing zeros and round-trips', () => {
    expect(unitsText(12_500_000)).toBe('12.5');
    expect(unitsText(3_000_000)).toBe('3');
    expect(unitsText(1)).toBe('0.000001');
    for (const m of [1, 999_999, 123_456_789, 5_000_000]) expect(parseUnits(unitsText(m))).toEqual({ ok: true, micro: m });
  });
});

describe('validate and summarise holdings', () => {
  const b = new Book();
  const inv = b.account('Brokerage', 'investment', 100_000);
  const chk = b.account('Checking', 'checking', 0);
  const base = { accountId: inv.id, name: 'Index fund', unitsMicro: 2_500_000, costMinor: 50_000, valueMinor: 60_000, valueDate: '2026-12-01' };

  it('accepts a good holding and explains each problem', () => {
    expect(validateHolding(base, b.state.accounts, '2026-12-14')).toEqual({});
    expect(validateHolding({ ...base, accountId: chk.id }, b.state.accounts, '2026-12-14').accountId).toMatch(/investment/);
    expect(validateHolding({ ...base, name: ' ' }, b.state.accounts, '2026-12-14').name).toBeDefined();
    expect(validateHolding({ ...base, unitsMicro: 0 }, b.state.accounts, '2026-12-14').units).toBeDefined();
    expect(validateHolding({ ...base, costMinor: -1 }, b.state.accounts, '2026-12-14').cost).toBeDefined();
    expect(validateHolding({ ...base, valueMinor: 1.5 }, b.state.accounts, '2026-12-14').value).toBeDefined();
    expect(validateHolding({ ...base, valueDate: '2026-12-15' }, b.state.accounts, '2026-12-14').valueDate).toMatch(/future/);
  });

  it('totals cost, value and gain, ranks by size, and compares with the recorded balance', () => {
    const s = holdingsSummary([h({ id: '1', name: 'Small', costMinor: 10_000, valueMinor: 8_000, valueDate: '2026-11-01' }), h({ id: '2', name: 'Big', costMinor: 20_000, valueMinor: 32_000 }), h({ id: '3', name: 'Free', costMinor: 0, valueMinor: 0 })], 45_000);
    expect(s.lines.map((l) => l.holding.name)).toEqual(['Big', 'Small', 'Free']);
    expect([s.costMinor, s.valueMinor, s.gainMinor]).toEqual([30_000, 40_000, 10_000]);
    expect(s.gainPct).toBeCloseTo(1 / 3);
    expect(s.lines[0]).toMatchObject({ gainMinor: 12_000, gainPct: 0.6 });
    expect(s.lines[1]).toMatchObject({ gainMinor: -2_000, gainPct: -0.2 });
    expect(s.lines[2]?.gainPct).toBeNull();
    expect(s.lines[0]?.share).toBeCloseTo(0.8);
    expect(s.differenceMinor).toBe(5_000);
    expect(s.oldestValueDate).toBe('2026-11-01');
  });

  it('handles no holdings', () => {
    expect(holdingsSummary([], 100)).toMatchObject({ lines: [], valueMinor: 0, gainPct: null, differenceMinor: 100, oldestValueDate: null });
  });

  it('flags damaged records from a backup', () => {
    expect(checkHoldingsIntegrity([h({ accountId: inv.id })], b.state)).toEqual([]);
    expect(checkHoldingsIntegrity([h({ accountId: 'missing' }), h({ id: 'h', accountId: inv.id })], b.state).length).toBeGreaterThan(0);
  });
});
