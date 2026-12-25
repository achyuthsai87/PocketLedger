/**
 * Rules that must hold for any ledger, checked against generated years of activity (thousands of random
 * purchases, splits, refunds, deletions, pending charges, card statements, loan payments and a second
 * currency, across the 2024 leap day). Each seed gives the same ledger every run.
 */
import { describe, expect, it } from 'vitest';
import { generateLedger, type Generated } from './generate';
import { buildItems, listTotals } from '@/features/transactions/items';
import { budgetProgress, spendingByCategory } from '@/domain/budgets';
import { cashForecast } from '@/domain/cashForecast';
import { addDays, addMonths, customPeriod, DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { statementProgress, statementsFor, upcomingPayments } from '@/domain/debt';
import { checkBooks, isCounted } from '@/domain/journal';
import { balancesByAccount } from '@/domain/ledger';
import { financialOverview } from '@/domain/overview';
import { periodSummary } from '@/domain/reports';
import { safeToSpend } from '@/domain/safeToSpend';
import { statementCheck } from '@/domain/reconcile';
import type { Budget } from '@/domain/types';

const NOW = '2027-01-01T00:00:00.000Z';
const runs: [string, () => Generated][] = [
  ['five years, seed 42', () => generateLedger({ from: '2022-01-01', to: '2026-12-20', perDay: 3, seed: 42 })],
  ['one year, seed 7', () => generateLedger({ from: '2024-01-01', to: '2024-12-31', perDay: 6, seed: 7 })],
  ['one year, seed 2026', () => generateLedger({ from: '2025-06-01', to: '2026-05-31', perDay: 6, seed: 2026 })],
];

describe.each(runs)('generated ledger: %s', (_name, make) => {
  const g = make();
  const s = g.state;
  const today = g.to;
  const accountsById = new Map(s.accounts.map((a) => [a.id, a]));
  const items = buildItems({ state: s, accountsById, categoriesById: new Map(s.categories.map((c) => [c.id, c])) });

  it('is big enough to mean something', () => {
    expect(g.count).toBeGreaterThan(1_500);
    expect(s.statements.length).toBeGreaterThan(20);
  });

  it('the books balance: every transaction nets to zero and assets − debts = equity in each currency', () => {
    const r = checkBooks(s);
    expect(r.unbalanced).toEqual([]);
    expect(r.orphanLines).toBe(0);
    expect(r.currencies.map((c) => [c.currency, c.equationHolds])).toEqual(expect.arrayContaining([['USD', true], ['INR', true]]));
    expect(r.ok).toBe(true);
  });

  it('each balance is the plain sum of its counted lines', () => {
    const counted = new Set(s.entries.filter(isCounted).map((e) => e.id));
    const sums = new Map<string, number>();
    for (const p of s.postings) if (p.ledgerKind === 'account' && counted.has(p.entryId)) sums.set(p.ledgerId, (sums.get(p.ledgerId) ?? 0) + p.amountMinor);
    for (const [id, bal] of balancesByAccount(s)) expect([accountsById.get(id)!.name, bal]).toEqual([accountsById.get(id)!.name, sums.get(id) ?? 0]);
  });

  it('every month’s spending agrees across Analytics, Budget, Activity and categories', () => {
    for (let start = `${g.from.slice(0, 7)}-01`; start <= today; start = addMonths(start, 1)) {
      const m = start.slice(0, 7);
      const period = customPeriod(start, addDays(addMonths(start, 1), -1));
      const summary = periodSummary(s, period, 'USD').spending;
      const byCategory = [...spendingByCategory(s, period, 'USD').values()].reduce((n, v) => n + v, 0);
      const overall = { id: 'all', categoryId: null, currencyCode: 'USD', period: 'monthly', amounts: [{ effectiveFrom: '2020-01-01', amountMinor: 1 }], createdAt: NOW, updatedAt: NOW } as Budget;
      const budget = budgetProgress(overall, s, period)!.spentMinor;
      const activity = listTotals(items.filter((it) => it.currency === 'USD' && it.date >= period.start && it.date <= period.end), today)?.spentMinor ?? 0;
      expect({ m, byCategory, budget, activity }).toEqual({ m, byCategory: summary, budget: summary, activity: summary });
      expect(summary).toBeGreaterThan(0);
    }
  });

  it('Home, Safe to spend and the forecast start from checking plus cash', () => {
    const input = { state: s, recurring: [], budgets: [], goals: [], contributions: [], today, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5 };
    const bal = balancesByAccount(s, { asOf: today });
    const expected = (bal.get(g.accounts.chk!.id) ?? 0) + (bal.get(g.accounts.cash!.id) ?? 0);
    const o = financialOverview(s, 'USD', today, DEFAULT_PERIOD_PREFS);
    expect(safeToSpend(input).spendableMinor).toBe(expected);
    expect(cashForecast(input).startMinor).toBe(expected);
    expect(o.checkingMinor + o.cashOnHandMinor).toBe(expected);
  });

  it('statements: each matches the books on its closing day and none is ever overdue (each was paid before its due date)', () => {
    for (const card of [g.accounts.visa!, g.accounts.amex!]) {
      const sts = statementsFor(card.id, s.statements);
      expect(sts.length).toBeGreaterThan(5);
      for (const st of sts) {
        expect(statementCheck(card, st, s).differenceMinor).toBe(0);
        const p = statementProgress(st, s, today, 5);
        expect(p.status).not.toBe('overdue');
        expect(p.remainingMinor).toBeGreaterThanOrEqual(0);
        expect(p.remainingMinimumMinor).toBeGreaterThanOrEqual(0);
        if (st.dueDate < today) expect(p.paidByDueMinor).toBeGreaterThanOrEqual(st.minimumPaymentMinor);
      }
      // Older bills are either paid or carried into a newer one: nothing old is still asked for.
      for (const st of sts.slice(1)) expect(['paid', 'carried']).toContain(statementProgress(st, s, today, 5).status);
    }
  });

  it('reminders never ask for a negative amount or for more than is owed', () => {
    const bal = balancesByAccount(s, { asOf: today });
    for (const p of upcomingPayments(s, today, 5)) {
      if (p.amountMinor === null) continue;
      expect(p.amountMinor).toBeGreaterThan(0);
      expect(p.amountMinor).toBeLessThanOrEqual(Math.max(-(bal.get(p.accountId) ?? 0), 0) || Infinity);
    }
  });
});
