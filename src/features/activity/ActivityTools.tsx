import { useState } from 'react';
import { Link } from 'react-router';
import { useLedger } from '@/app/ledger';
import { Sheet } from '@/components/ui';
import { addDays, addMonths, diffDays } from '@/domain/dates';
import { RuleSheet } from '../recurring/RuleSheet';
import { SubscriptionsCard } from '../recurring/SubscriptionsCard';
import type { ActivityItem } from '../transactions/items';

export function ActivityTools({ items, select, onSelect }: {onSelect?:()=>void; items: ActivityItem[]; select: (date:string) => void }) {
  const L = useLedger();
  const [panel,setPanel] = useState('');
  const [editing,setEditing] = useState('');
  const [start,setStart] = useState(L.today.slice(0,7)+'-01');
  const first = (new Date(start+'T12:00:00Z').getUTCDay() - L.prefs.weekStartsOn + 7) % 7;
  const dates = Array.from({length:diffDays(start,addMonths(start,1))},(_,i) => addDays(start,i));
  const rules = L.recurring.filter(r => r.isSubscription && L.accountsById.get(r.accountId)?.currencyCode === L.base);
  const counts = new Map<string,number>();
  if (panel === 'Calendar') for (const i of items) counts.set(i.date,(counts.get(i.date) ?? 0)+1);
  return <>
    <div className="activity-tools flex flex-wrap gap-1">
      <button className="chip" onClick={() => setPanel('Calendar')}>Calendar</button>
      <Link className="chip" to="/recurring">Scheduled</Link>
      <button className="chip" onClick={() => setPanel('Subscriptions')}>Subscriptions</button>
      {onSelect && <button className="chip" onClick={onSelect}>Select</button>}
    </div>
    {panel === 'Calendar' && <Sheet open title="Calendar" onClose={() => setPanel('')}>
      <div className="flex items-center justify-between">
        <button className="btn" aria-label="Previous month" onClick={() => setStart(addMonths(start,-1))}>←</button>
        <strong>{L.fmt.date(start,'month')}</strong>
        <button className="btn" aria-label="Next month" onClick={() => setStart(addMonths(start,1))}>→</button>
      </div>
      <p className="muted my-3 text-sm">Choose a day to see its transactions. This replaces your current filters.</p>
      <div className="grid grid-cols-7 gap-y-1 text-center">
        {dates.slice(0,7).map((date,i) => <span className="muted text-xs" key={date}>{L.fmt.date(addDays(start,i-first),'weekdayShort')}</span>)}
        {dates.map((date,i) => <button key={date} className={'min-h-12 rounded-xl '+(counts.has(date) ? 'bg-accent-t font-semibold text-selected-ink' : '')}
          style={i===0 ? {gridColumnStart:first+1} : undefined} aria-label={date+', '+(counts.get(date) ?? 0)+' transactions'}
          onClick={() => {select(date);setPanel('');}}>
          {i+1}<span className="block text-xs">{counts.get(date)}</span>
        </button>)}
      </div>
    </Sheet>}
    {panel === 'Subscriptions' && !editing && <Sheet open title={'Subscriptions · '+L.base} onClose={() => setPanel('')}>
      <div className="space-y-3">
        <SubscriptionsCard onOpen={setEditing}/>
        {!rules.length && <p>No subscriptions in {L.base} yet. Add one to track its monthly and yearly cost.</p>}
        {rules.length > 0 && <details><summary className="min-h-11">All subscriptions, including paused</summary>
          {rules.map(r => <button key={r.id} className="btn w-full" onClick={() => setEditing(r.id)}>{r.name}</button>)}
        </details>}
        <button className="btn btn-primary w-full" onClick={() => setEditing('new')}>Add subscription</button>
      </div>
    </Sheet>}
    {editing && <RuleSheet subscription id={editing === 'new' ? undefined : editing} onClose={() => setEditing('')} />}
  </>;
}
