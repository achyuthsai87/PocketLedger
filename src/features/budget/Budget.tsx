import { Link } from 'react-router';
import { CurrencySwitch } from '@/components/CurrencyTracking';
import { useBudgetTab } from '@/app/sessionState';
import { useLedger } from '@/app/ledger';
import { Page, Segmented } from '@/components/ui';
import { Budgets } from './Budgets';
import { Goals } from './Goals';
import { Plan } from './Plan';

export function Budget() {
  const [tab, setTab] = useBudgetTab();
  const { base } = useLedger();
  return (
    <Page title="Planning" avatar action={<CurrencySwitch />}>
      <Segmented label="Budget section" value={tab} onChange={setTab} options={[{ value: 'budgets', label: 'Budgets' }, { value: 'goals', label: 'Goals' }, { value: 'plan', label: 'Cash flow' }]} />
      <Link to="/planner" className="flex min-h-11 items-center justify-between rounded-2xl bg-card px-4 font-semibold text-accent">Debt payoff planner <span aria-hidden>→</span></Link>
      {tab === 'budgets' ? <Budgets /> : tab === 'goals' ? <Goals /> : <Plan key={base} />}
    </Page>
  );
}
