import { useState } from 'react';
import { useLedger } from '@/app/ledger';
import { addDays, addMonths, diffDays } from '@/domain/dates';
import type { ActivityItem } from '../transactions/items';

export function DateCalendar({ items, select, anchor }: { anchor?:string; items: ActivityItem[]; select: (date:string) => void }) {
  const L = useLedger();
  const [panel,setPanel] = useState('');
  const [start,setStart] = useState((anchor||L.today).slice(0,7)+'-01');
  const first = (new Date(start+'T12:00:00Z').getUTCDay() - L.prefs.weekStartsOn + 7) % 7;
  const dates = Array.from({length:diffDays(start,addMonths(start,1))},(_,i) => addDays(start,i));
  const counts = new Map<string,number>();
  if (panel === 'Calendar') for (const i of items) counts.set(i.date,(counts.get(i.date) ?? 0)+1);
  return <div className="mt-2">
    <button className="min-h-11 font-medium text-accent" aria-expanded={panel==='Calendar'} onClick={()=>setPanel(panel?'':'Calendar')}>Calendar</button>
    {panel==='Calendar' && <div role="group" aria-label="Calendar">
      <div className="flex items-center justify-between">
        <button className="btn" aria-label="Previous month" onClick={() => setStart(addMonths(start,-1))}>←</button>
        <strong>{L.fmt.date(start,'month')}</strong>
        <button className="btn" aria-label="Next month" onClick={() => setStart(addMonths(start,1))}>→</button>
      </div>
      <p className="muted my-3 text-sm">Choose a day. Counts include all transactions before filters.</p>
      <div className="grid grid-cols-7 gap-y-1 text-center">
        {dates.slice(0,7).map((date,i) => <span className="muted text-xs" key={date}>{L.fmt.date(addDays(start,i-first),'weekdayShort')}</span>)}
        {dates.map((date,i) => <button key={date} className={'min-h-12 rounded-xl '+(counts.has(date) ? 'bg-accent-t font-semibold text-selected-ink' : '')}
          style={i===0 ? {gridColumnStart:first+1} : undefined} aria-label={date+', '+(counts.get(date) ?? 0)+' transactions'}
          onClick={() => {select(date);setPanel('');}}>
          {i+1}<span className="block text-xs">{counts.get(date)}</span>
        </button>)}
      </div>
    </div>}
  </div>;
}
