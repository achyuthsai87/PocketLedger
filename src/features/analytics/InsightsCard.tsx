import { useMemo } from 'react';
import { Link } from 'react-router';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card } from '@/components/ui';
import { describeInsight, spendingInsights } from '@/domain/spendingInsights';

export function InsightsCard({ currency }: { currency: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const r = useMemo(() => spendingInsights(L.state, L.plans.budgets, L.today, currency, L.prefs), [L.state, L.plans.budgets, L.today, currency, L.prefs]);
  const rows = r.insights.filter(i => ['streak_down', 'large_expense', 'over_budget_streak'].includes(i.kind));
  if (!rows.length) return null;
  return (
    <Card title="Spending patterns">
      <ul className="space-y-3 text-[15px]">{rows.map((i, index) => (
        <li key={index}>
          {describeInsight(i, { money: (n, c) => fmt.money(n, c), categoryName: id => L.categoriesById.get(id)?.name ?? 'Category' })}{' '}
          {i.entryId && <button type="button" className="underline" onClick={() => openSheet({ kind: 'tx', id: i.entryId! })}>View purchase</button>}
          {i.kind === 'over_budget_streak' && <Link to="/budget" className="underline">Review budget</Link>}
        </li>
      ))}</ul>
    </Card>
  );
}
