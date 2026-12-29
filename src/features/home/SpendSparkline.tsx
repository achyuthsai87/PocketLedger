import { useId, useState } from 'react';
import { Sheet } from '@/components/ui';
import { TxList } from '../transactions/TxList';
import type { ActivityItem } from '../transactions/items';
import { isCounted } from '@/domain/journal';
import { useLedger } from '@/app/ledger';
import { addDays } from '@/domain/dates';
import type { SpendingByDay } from '@/domain/monthStory';

function daily(values: number[]) {
  return values.map((value, i) => value - (values[i-1] ?? 0));
}

/** Compare like-for-like days. Keep the native range input for keyboard,
 * touch and assistive technology, with the SVG as its visual track. */
export function SpendSparkline({ items, s, start, previousStart }: {
  items: ActivityItem[]; s: SpendingByDay; start: string; previousStart: string;
}) {
  const id = useId();
  const [review, setReview] = useState(false);
  const { fmt, base } = useLedger();
  const [running, setRunning] = useState(true);
  const [selection, select] = useState<number>();
  const money = (n:number) => fmt.money(n,base);
  const current = running ? s.current : daily(s.current);
  const previous = (running ? s.previous : daily(s.previous)).slice(0,current.length);
  const last = current.length - 1;
  if (last < 0) return null;
  if (money(0) === '••••') return <p className="muted py-4 text-sm">Show amounts to explore spending.</p>;
  const index = Math.min(selection ?? last,last);
  const day = addDays(start,index);
  const date = fmt.date(day,'short');
  const entries = review ? items.filter(i => i.date === day && i.currency === base && isCounted(i.entry)) : [];
  const prior = previous[index];
  const priorDate = fmt.date(addDays(previousStart,index),'short');
  const value = money(current[index]!);
  const low = Math.min(0,...current,...previous);
  const high = Math.max(0,...current,...previous);
  const x = (i:number) => last ? i * 300 / last : 150;
  const y = (n:number) => 100 - 92 * (n-low)/(high-low || 1);
  const path = (points:number[]) => points.map((n,i) => (i ? 'L' : 'M') + x(i) + ',' + y(n)).join(' ');
  const point = x(index);
  return <div data-sparkline className="spend-explorer">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="muted text-sm">{running ? 'Through' : 'On'} {date}</p>
        <strong className="tnum break-words text-2xl tracking-tight">{value}</strong>
      </div>
      <div className="trend-switch">
        <button aria-pressed={running} onClick={() => setRunning(true)}>Total</button>
        <button aria-pressed={!running} onClick={() => setRunning(false)}>Daily</button>
      </div>
    </div>
    <div className="trend-plot">
      <svg viewBox="0 0 300 108" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={id} x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".26"/>
          <stop offset="1" stopColor="currentColor" stopOpacity=".01"/>
        </linearGradient></defs>
        {[8,54,100].map(h => <path key={h} d={'M0 '+h+'H300'} stroke="var(--line)" strokeDasharray="2 4"/>)}
        <path d={'M0 '+y(0)+'H300'} stroke="var(--line)"/>
        {previous.length > 1 && <path d={path(previous)} fill="none" stroke="var(--ink2)" strokeDasharray="4 4" strokeWidth="1.5"/>}
        {last > 0 && <>
          <path d={path(current)+' L300 '+y(0)+' H0 Z'} fill={'url(#'+id+')'}/>
          <path d={path(current)} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
        </>}
        <path d={'M'+point+' 4V104'} stroke="currentColor" opacity=".45"/>
      </svg>
      <span style={{left:point/3+'%',top:y(current[index]!)*100/108+'%'}}/>
      {last > 0 && <input aria-label="Explore spending by day" aria-valuetext={date+' '+value+(prior === undefined ? '' : ', '+priorDate+' '+money(prior))}
        type="range" min={0} max={last} value={index} onChange={e=>select(e.currentTarget.valueAsNumber)}/>}
    </div>
    <div className="flex items-center justify-between gap-2 text-sm">
      <button className="min-h-11 text-accent font-semibold" aria-label={'View activity for '+date} onClick={()=>setReview(true)}>{date} activity ›</button>
      {review && <Sheet open title={date+' activity'} onClose={()=>setReview(false)}>
        {entries.length ? <TxList items={entries}/> : <p>No activity on {date}.</p>}
      </Sheet>}
      <span className="muted">{prior !== undefined ? <><span aria-hidden>┄ </span>{priorDate} · {money(prior)}</> : 'No comparison available'}</span>
      {index !== last ? <button className="min-h-11 font-semibold text-accent" onClick={()=>select(undefined)}>Today</button> :
        last > 0 && <span className="muted flex min-h-11 items-center">Slide</span>}
    </div>
  </div>;
}
