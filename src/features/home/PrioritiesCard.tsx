import { useMemo } from 'react';
import { Link } from 'react-router';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, StatusBadge } from '@/components/ui';
import { budgetPeriod, budgetProgress } from '@/domain/budgets';
import { sinkingFunds } from '@/domain/planning';
import { goalProgress } from '@/domain/goals';
import { priorities, type PriorityKind } from '@/domain/priorities';
import { safeToSpend } from '@/domain/safeToSpend';
import { spendingInsights } from '@/domain/spendingInsights';
import { useSafeToSpendInput } from './SafeToSpendCard';
import { useBillLikeIds } from '@/features/recurring/BillSuggestions';

const TONE: Record<PriorityKind, 'bad' | 'warn' | 'neutral'> = { overdue: 'bad', short: 'bad', due_soon: 'warn', budget_over: 'bad', budget_projected: 'warn', budget_near: 'warn', goal_behind: 'neutral', spending_up: 'neutral' };
const WORD: Record<PriorityKind, string> = { overdue: 'Overdue', short: 'Short', due_soon: 'Soon', budget_over: 'Over', budget_projected: 'On pace to exceed', budget_near: 'Near limit', goal_behind: 'Behind', spending_up: 'Up' };

/** The few things most worth attention, from fixed rules. Hidden when there are none. */
export function PrioritiesCard() {
  const L = useLedger();
  const fmt = useFmt();
  const input = useSafeToSpendInput();
  const billIds = useBillLikeIds();
  const list = useMemo(() => {
    const safe = safeToSpend(input);
    const budgets = L.plans.budgets
      .filter((b) => b.period === 'monthly' && b.currencyCode === L.base)
      .map((b) => { const p = budgetProgress(b, L.state, budgetPeriod(b, L.today, L.prefs)); return p ? { ...p, name: b.categoryId ? L.categoriesById.get(b.categoryId)?.name ?? 'Category' : 'All spending' } : null; })
      .filter((x): x is NonNullable<typeof x> => !!x);
    const funds = sinkingFunds(L.plans.goals, L.plans.contributions, L.base, L.today, L.prefs);
    const contributedThisMonth = new Map(funds.funds.map(f => [f.goal.id, Math.max(0, f.thisMonthMinor)]));
    return priorities({
      today: L.today, currency: L.base, safe, budgets, projection: { state: L.state, recurring: L.recurring }, contributedThisMonth, leadDays: L.settings.reminderLeadDays,
      goals: funds.funds.map(f => ({
        ...goalProgress(f.goal, L.plans.contributions, L.today), goal: { ...f.goal, targetDate: f.targetDate },
        perMonthMinor: f.stillThisMonthMinor + (contributedThisMonth.get(f.goal.id) ?? 0),
      })),
      insights: spendingInsights(L.state, L.plans.budgets, L.today, L.base, L.prefs, billIds).insights,
      money: (n, c) => fmt.money(n, c), categoryName: (id) => L.categoriesById.get(id)?.name ?? 'Category',
    });
  }, [L, fmt, input, billIds]);
  if (!list.length) return null;
  return (
    <Card title="Needs attention">
      <ul className="divide-y divide-line">
        {list.map((p) => (
          <li key={p.id}>
            <Link to={p.href} className="flex min-h-14 items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{p.title}</span>
                <span className="muted block text-[13px]">{p.detail}</span>
              </span>
              <StatusBadge tone={TONE[p.kind]}>{WORD[p.kind]}</StatusBadge>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
