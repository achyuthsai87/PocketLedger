import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card } from '@/components/ui';
import { describeInsight, spendingInsights } from '@/domain/spendingInsights';

/** Pointers worth a look, from this month’s recorded spending. Never a judgement. */
export function InsightsCard({ currency }: { currency: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const r = useMemo(() => spendingInsights(L.state, L.plans.budgets, L.today, currency, L.prefs), [L.state, L.plans.budgets, L.today, currency, L.prefs]);
  const text = (i: (typeof r.insights)[number]) => describeInsight(i, { money: (n, c) => fmt.money(n, c), categoryName: (id) => L.categoriesById.get(id)?.name ?? 'Category' });
  return (
    <Card title="Worth a look">
      {r.insights.length ? (
        <ul className="space-y-2.5 text-[15px]">{r.insights.slice(0, 8).map((i, k) => <li key={`${i.kind}-${i.categoryId ?? i.merchant ?? i.entryId}-${k}`}>{text(i)}</li>)}</ul>
      ) : (
        <p className="muted text-sm">{r.tooEarly ? 'Month-to-month comparisons start once a week of the month has passed, so a short stretch is never compared with a full month.' : 'Nothing stands out compared with the same days last month.'}</p>
      )}
      <p className="muted mt-3 text-[12px]">Based on your recorded transactions. These are observations to review, not advice. This month so far is compared with the same number of days last month.</p>
    </Card>
  );
}
