import { useMemo, useRef, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { Card, Sheet, Stat } from '@/components/ui';
import { CategoryDonut } from '@/components/CategoryDonut';
import { PeriodPicker, usePeriod } from '@/components/PeriodPicker';
import { categoryTotals, periodSummary } from '@/domain/reports';
import { throughToday } from '@/domain/analytics';
import { isCounted } from '@/domain/journal';
import { TxList } from '../transactions/TxList';
import type { ActivityItem } from '../transactions/items';

export function AccountActivity({ id, currency, items }: { id: string; currency: string; items: ActivityItem[] }) {
  const L = useLedger();
  const activityTitle = useRef<HTMLSpanElement>(null);
  const { period, setPeriod } = usePeriod(`account.${id}`);
  const [all, setAll] = useState(false);
  const [category, setCategory] = useState('');
  const selected = items.filter(i => i.date >= period.start && i.date <= period.end);
  const activity = all ? items : selected;
  const { summary, rows } = useMemo(() => {
    // Transfers appear on both accounts. Only the payer incurs the fee or interest.
    const entries = items.filter(i => i.entry.kind !== 'transfer' || i.accountIds[0] === id).map(i => i.entry);
    const ids = new Set(entries.map(e => e.id));
    const state = { ...L.state, entries, postings: L.state.postings.filter(p => ids.has(p.entryId)) };
    const window = throughToday(period, L.today);
    return {
      summary: periodSummary(state, window, currency),
      rows: categoryTotals(state, window, currency, 'expense').map(({categoryId, amountMinor}) => ({
        id: categoryId, amountMinor, tone: L.toneOf(categoryId),
        name: L.categoriesById.get(categoryId)?.name ?? 'Uncategorized',
        iconKey: L.categoriesById.get(categoryId)?.iconKey,
      })),
    };
  }, [L, items, id, currency, period]);
  const range = id + ':' + period.start + ':' + period.end;
  return <>
    <Card title="Account analytics" action={<button className="min-h-11 text-sm font-semibold text-accent" onClick={() => {
      activityTitle.current?.focus({preventScroll:true});
      activityTitle.current?.scrollIntoView({block:'center'});
    }}>View activity</button>}>
      <PeriodPicker period={period} onChange={next => { setPeriod(next); setAll(false); }} />
      <div className="mt-2 grid grid-cols-2 gap-3">
        <Stat label="Income" value={L.fmt.money(summary.income, currency)} />
        <Stat label="Expenses" value={L.fmt.money(summary.spending, currency)} />
      </div>
      <p className="muted mt-2 text-xs">Posted transactions only · excludes money moved between accounts</p>
      {rows.length ? <CategoryDonut key={range} rows={rows} currency={currency} onOpen={setCategory} compact />
        : <p className="muted mt-3 text-sm">No category spending in this period.</p>}
    </Card>
    <Card title={<span ref={activityTitle} tabIndex={-1}>Activity</span>} action={<button className="min-h-11 text-sm font-semibold text-accent" onClick={() => setAll(!all)}>{all ? 'Selected period' : 'All dates'}</button>}>
      <p className="muted text-sm">{all ? 'All dates' : L.fmt.date(period.start,'short')+' – '+L.fmt.date(period.end,'short')} · {activity.length} {activity.length === 1 ? 'transaction' : 'transactions'}</p>
      {activity.length ? <TxList items={activity} pageKey={'account:'+(all ? id : range)} /> : <p className="muted text-sm">{items.length ? 'No transactions in this period.' : 'No entries for this account yet.'}</p>}
    </Card>
    {category && <Sheet open title={L.categoriesById.get(category)?.name ?? 'Purchases'} onClose={() => setCategory('')}>
      <TxList items={selected.filter(i => i.date <= L.today && isCounted(i.entry) && i.categoryIds.includes(category) && i.accountIds[0] === id)} />
    </Sheet>}
  </>;
}
