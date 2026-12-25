/** Timings for the main calculations on a large ledger. Run with STRESS=1; prints a table. */
import { describe, expect, it } from 'vitest';
import { generateLedger } from './generate';
import { buildItems, listTotals } from '@/features/transactions/items';
import { budgetProgress, spendingByCategory } from '@/domain/budgets';
import { cashForecast, usualMonth } from '@/domain/cashForecast';
import { customPeriod, DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { upcomingPayments, statementProgress } from '@/domain/debt';
import { checkBooks } from '@/domain/journal';
import { balancesByAccount } from '@/domain/ledger';
import { financialOverview } from '@/domain/overview';
import { periodSummary } from '@/domain/reports';
import { safeToSpend } from '@/domain/safeToSpend';
import { billSuggestions } from '@/domain/billQuestions';
import { cardOverview } from '@/domain/cardOverview';
import { spendingInsights } from '@/domain/spendingInsights';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
describe.runIf(env.STRESS)('benchmark', () => {
  it('times each screen’s calculation', { timeout: 600_000 }, () => {
    for (const perDay of [5, 25]) {
      const g = generateLedger({ from: '2022-01-01', to: '2026-12-31', perDay });
      const today = '2026-12-31';
      const s = g.state;
      const input = { state: s, recurring: [], budgets: [], goals: [], contributions: [], today, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, payday: { frequency: 'twice_monthly' as const, days: [1, 15] } };
      const month = customPeriod('2026-12-01', '2026-12-31');
      const maps = { state: s, accountsById: new Map(s.accounts.map((a) => [a.id, a])), categoriesById: new Map(s.categories.map((c) => [c.id, c])) };
      const time = (name: string, fn: () => unknown) => { const t = performance.now(); fn(); return [name, Math.round(performance.now() - t)] as const; };
      const rows = [
        time('balances', () => balancesByAccount(s)),
        time('Home overview', () => financialOverview(s, 'USD', today, DEFAULT_PERIOD_PREFS)),
        time('Safe to spend', () => safeToSpend(input)),
        time('forecast', () => cashForecast(input)),
        time('usual month', () => usualMonth(s, 'USD', today, DEFAULT_PERIOD_PREFS, [])),
        time('Activity list', () => listTotals(buildItems(maps).filter((i) => i.currency === 'USD'), today)),
        time('Analytics month', () => periodSummary(s, month, 'USD')),
        time('Budget by category', () => spendingByCategory(s, month, 'USD')),
        time('upcoming payments', () => upcomingPayments(s, today, 5)),
        time('statement progress (all)', () => s.statements.forEach((st) => statementProgress(st, s, today, 5))),
        time('card overview', () => cardOverview(g.accounts.visa!, s, balancesByAccount(s).get(g.accounts.visa!.id) ?? 0, today, 5)),
        time('bill suggestions', () => billSuggestions(s, [], today)),
        time('insights', () => spendingInsights(s, [], today, 'USD', DEFAULT_PERIOD_PREFS)),
        time('check books', () => checkBooks(s)),
      ];
      console.log(`\n${g.count} entries, ${s.postings.length} lines, ${s.statements.length} statements`);
      for (const [n, ms] of rows) console.log(`  ${n.padEnd(26)} ${String(ms).padStart(6)} ms`);
      expect(g.count).toBeGreaterThan(1000);
      void budgetProgress;
    }
  });
});
