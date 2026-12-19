import { expect, it } from 'vitest';
import { Book } from '../helpers';
import { balancesByAccount, totalsByCurrency } from '@/domain/ledger';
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
for (const n of [5_000, 20_000]) {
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
