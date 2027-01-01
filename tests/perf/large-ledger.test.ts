import { budgetOverview } from '@/domain/budgetOverview';
import type { Budget } from '@/domain/types';
import { expect, it } from 'vitest';
import { Book } from '../helpers';
import { balancesByAccount, ledgerSummary, totalsByCurrency } from '@/domain/ledger';
import { financialOverview } from '@/domain/overview';
import { safeToSpend } from '@/domain/safeToSpend';
import { cashForecast, usualMonth } from '@/domain/cashForecast';
import { upcomingPayments } from '@/domain/debt';
import { spendingInsights } from '@/domain/spendingInsights';
import { periodSummary } from '@/domain/reports';
import { wealthHistory } from '@/domain/history';
import { addDays, DEFAULT_PERIOD_PREFS, lastMonths, periodContaining } from '@/domain/dates';
import { buildItems } from '@/features/transactions/items';
import type { LedgerState } from '@/domain/types';

const TODAY = '2026-12-10';
function make(n: number) {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 5_000_000, { openingDate: '2020-01-01' });
  const sav = b.account('Savings', 'savings', 1_000_000, { openingDate: '2020-01-01' });
  const card = b.account('Visa', 'credit_card', 0, { openingDate: '2020-01-01', debt: { aprBp: 2400, minimumPaymentMinor: 3500, paymentDueDay: 15, statementCloseDay: 20 } });
  const cats = ['sys-groceries', 'sys-dining', 'sys-transport', 'sys-shopping', 'sys-utilities'];
  for (let i = 0; i < 500; i++) {
    const date = addDays('2024-12-10', i * 2);
    if (i % 10 === 0) b.entry({ type: 'income', accountId: chk.id, amountMinor: 300_000, date, categoryId: 'sys-salary' });
    else if (i % 7 === 0) b.transfer({ fromAccountId: chk.id, toAccountId: i % 2 ? sav.id : card.id, amountMinor: 20_000, date });
    else b.entry({ type: 'expense', accountId: i % 3 ? chk.id : card.id, amountMinor: 1_000 + (i * 37) % 9000, date, categoryId: cats[i % 5]!, merchant: `Shop ${i % 40}` });
  }
  const s = b.state as LedgerState;
  const baseE = [...s.entries.filter((e) => e.kind !== 'opening')], baseP = [...s.postings];
  for (let k = 1; s.entries.length < n; k++) {
    for (const e of baseE) {
      if (s.entries.length >= n) break;
      const id = `${e.id}-${k}`;
      s.entries.push({ ...e, id, date: addDays(e.date, -k * 3) });
      for (const p of baseP) if (p.entryId === e.id) s.postings.push({ ...p, id: `${p.id}-${k}`, entryId: id });
    }
  }
  return s;
}
/**
 * Large ledgers stay quick. On a laptop every call takes under about 50 ms at 20,000 entries
 * (an iPhone is a few times slower). The limit is far above that, so this only catches
 * something that grows much faster than the ledger, never a slow test machine.
 */
const LIMIT_MS = 1_500;
const time = (label: string, f: () => unknown) => { const t = performance.now(); f(); const ms = performance.now() - t; expect(ms, label).toBeLessThan(LIMIT_MS); };
for (const n of [5_000, 20_000, 50_000]) {
  it(`stays quick with ${n} entries`, () => {
    const s = make(n);
    expect(s.entries.length).toBeGreaterThanOrEqual(n);
    const input = { state: s, recurring: [], budgets: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5 };
    time('balances', () => balancesByAccount(s, { asOf: TODAY }));
    time('totals', () => totalsByCurrency(s, { asOf: TODAY }));
    time('overview', () => financialOverview(s, 'USD', TODAY, DEFAULT_PERIOD_PREFS));
    time('safeToSpend', () => safeToSpend(input));
    time('cashForecast', () => cashForecast(input));
    time('usualMonth', () => usualMonth(s, 'USD', TODAY, DEFAULT_PERIOD_PREFS));
    time('upcomingPayments', () => upcomingPayments(s, TODAY, 5, 60));
    time('spendingInsights', () => spendingInsights(s, [], TODAY, 'USD', DEFAULT_PERIOD_PREFS));
    time('periodSummary', () => periodSummary(s, periodContaining('month', TODAY), 'USD'));
    time('wealthHistory 12m', () => wealthHistory(s, lastMonths(12, TODAY, DEFAULT_PERIOD_PREFS), 'USD', TODAY));
    const L = { state: s, accountsById: new Map(s.accounts.map((a) => [a.id, a])), categoriesById: new Map(s.categories.map((c) => [c.id, c])) };
    let items: ReturnType<typeof buildItems> = [];
    time('buildItems', () => { items = buildItems(L as never); });
    time('search "shop 1"', () => items.filter((i) => i.search.includes('shop 1')));
  }, 600_000);
}

/**
 * A realistic five-year ledger (about 10,000 transactions with card statements, refunds, splits and a
 * loan) with a limit on every screen's calculation. Each takes under about 30 ms on a laptop, so 250 ms
 * leaves room for a slow test machine while still catching a calculation that starts rescanning the
 * whole ledger per item, as statement checks once did (430 ms at this size).
 */
it('every screen’s calculation stays under 250 ms on five years of realistic activity', async () => {
  const { generateLedger } = await import('../stress/generate');
  const { checkBooks } = await import('@/domain/journal');
  const { statementProgress } = await import('@/domain/debt');
  const { cardOverview } = await import('@/domain/cardOverview');
  const { billSuggestions } = await import('@/domain/billQuestions');
  const { spendingByCategory } = await import('@/domain/budgets');
  const { listTotals } = await import('@/features/transactions/items');
  const { customPeriod } = await import('@/domain/dates');
  const g = generateLedger({ from: '2022-01-01', to: '2026-12-31', perDay: 5 });
  const s = g.state, today = '2026-12-31';
  expect(g.count).toBeGreaterThan(9_000);
  const input = { state: s, recurring: [], budgets: [], goals: [], contributions: [], today, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, payday: { frequency: 'twice_monthly' as const, days: [1, 15] } };
  const month = customPeriod('2026-12-01', '2026-12-31');
  const L = { state: s, accountsById: new Map(s.accounts.map((a) => [a.id, a])), categoriesById: new Map(s.categories.map((c) => [c.id, c])) };
  const limit = (label: string, f: () => unknown, ms = 250) => { const t = performance.now(); f(); expect(performance.now() - t, label).toBeLessThan(ms); };
  limit('balances', () => balancesByAccount(s));
  limit('Home overview', () => financialOverview(s, 'USD', today, DEFAULT_PERIOD_PREFS));
  limit('Safe to spend', () => safeToSpend(input));
  limit('forecast', () => cashForecast(input));
  limit('usual month', () => usualMonth(s, 'USD', today, DEFAULT_PERIOD_PREFS, []));
  limit('Activity list', () => listTotals(buildItems(L as never).filter((i) => i.currency === 'USD'), today));
  limit('Analytics month', () => periodSummary(s, month, 'USD'));
  limit('Budget by category', () => spendingByCategory(s, month, 'USD'));
  limit('upcoming payments', () => upcomingPayments(s, today, 5));
  // About 4 ms now; rescanning the ledger per statement took over 300 ms.
  limit('every statement', () => s.statements.forEach((st) => statementProgress(st, s, today, 5)), 100);
  limit('card overview', () => cardOverview(g.accounts.visa!, s, balancesByAccount(s).get(g.accounts.visa!.id) ?? 0, today, 5));
  limit('bill suggestions', () => billSuggestions(s, [], today));
  limit('insights', () => spendingInsights(s, [], today, 'USD', DEFAULT_PERIOD_PREFS));
  limit('check books', () => checkBooks(s));
}, 120_000);

it('reuses six months of ledger scans across all budget cards and projections', () => {
  const state = make(20_000);
  const budgets: Budget[] = state.categories.filter(c => c.type === 'expense').map(c => ({
    id: c.id, categoryId: c.id, currencyCode: 'USD', period: 'monthly',
    amounts: [{ amountMinor: 100_000, effectiveFrom: '2024-01-01' }],
    createdAt: TODAY, updatedAt: TODAY,
  }));
  expect(budgets.length).toBeGreaterThan(6);
  let scans = 0;
  const measured = { ...state, get postings() { scans++; return state.postings; } };
  time('full budget overview', () => {
    const result = budgetOverview(budgets, { state: measured, recurring: [] }, TODAY, DEFAULT_PERIOD_PREFS, 'USD');
    expect(result.history).toHaveLength(budgets.length);
    expect(result.history.every(item => item.h.length === 5)).toBe(true);
    expect(result.totals?.spentMinor).toBe(periodSummary(state, { ...periodContaining('month', TODAY), end: TODAY }, 'USD').spending);
  });
  expect(scans).toBeLessThanOrEqual(8); // six periods, this month through today and one forecast index
}, 60_000);

it('matches independent balance and currency calculations at 50,000 entries', () => {
  const state = make(50_000);
  for (const [i, entry] of state.entries.entries()) {
    if (i % 13 === 0) entry.status = 'pending';
    if (i % 17 === 0) entry.status = 'void';
  }
  const asOf = '2026-03-01';
  const snapshot = ledgerSummary(state, asOf);
  expect(snapshot.balances).toEqual(balancesByAccount(state, { asOf }));
  expect(snapshot.available).toEqual(balancesByAccount(state, { asOf, includePending: true }));
  expect(snapshot.totals).toEqual(totalsByCurrency(state, { asOf }));
});
