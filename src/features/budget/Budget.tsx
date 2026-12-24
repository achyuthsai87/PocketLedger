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
    <Page title="Budget" avatar action={<CurrencySwitch />}>
      <Segmented label="Budget section" value={tab} onChange={setTab} options={[{ value: 'budgets', label: 'Budgets' }, { value: 'goals', label: 'Goals' }, { value: 'plan', label: 'Plan' }]} />
      {tab === 'budgets' ? <Budgets /> : tab === 'goals' ? <Goals /> : <Plan key={base} />}
    </Page>
  );
}
