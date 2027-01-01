import { groupKeys } from '@/components/groupKeys';
import { useState, useMemo, useRef } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useSessionState } from '@/app/sessionState';
import { useFmt, useLedger } from '@/app/ledger';
import { isISODate, customPeriod, periodContaining, shiftPeriod, type Period, type PeriodKind } from '@/domain/dates';

const KINDS: { value: PeriodKind; label: string }[] = [
  { value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }, { value: 'custom', label: 'Custom' },
];

export function usePeriod(screen: 'home' | 'analytics' | `account.${string}`) {
  const { today, prefs } = useLedger();
  const [selection, setSelection] = useSessionState<string>(screen + '.period', 'month');
  const period = useMemo(() => {
    const [kind, start, end] = selection.split(':');
    // Keep current periods relative and respect changes to the ledger calendar.
    if (kind === 'custom' && isISODate(start) && isISODate(end)) return customPeriod(start, end);
    if (kind === 'day' || kind === 'week' || kind === 'month' || kind === 'year') {
      return periodContaining(kind, isISODate(start) ? start : today, prefs);
    }
    return periodContaining('month', today, prefs);
  }, [selection, today, prefs]);
  const setPeriod = (next: Period) => {
    if (next.kind === 'custom') setSelection([next.kind, next.start, next.end].join(':'));
    else setSelection(next.start <= today && today <= next.end ? next.kind : next.kind + ':' + next.start);
  };
  return { period, setPeriod };
}

export function PeriodPicker({ period, onChange, lifetime, onLifetime }: { lifetime?: boolean; onLifetime?: () => void; period: Period; onChange: (p: Period) => void }) {
  const { today, prefs } = useLedger();
  const fmt = useFmt();
  const keyboard = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  const swipe=useRef<{x:number;y:number}|null>(null);
  const [open, setOpen] = useState(false);
  const label = lifetime ? 'All Time' : period.kind === 'custom' && period.start === period.end ? fmt.date(period.start, 'medium') :
    period.kind === 'day' ? fmt.date(period.start, 'weekday')
      : period.kind === 'month' && prefs.monthStartDay === 1 ? fmt.date(period.start, 'month')
        : period.kind === 'year' ? period.start.slice(0, 4)
          : `${fmt.date(period.start, period.kind === 'custom' ? 'medium' : 'short')} – ${fmt.date(period.end, period.kind === 'custom' ? 'medium' : 'short')}`;
  return (
    <div className="flex flex-col gap-2" onKeyDown={event => {
      if (open && event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}>
      <div className="flex touch-pan-y items-center gap-1"
        onTouchStart={e=>{const t=e.touches[0];swipe.current=t && e.touches.length===1?{x:t.clientX,y:t.clientY}:null;}}
        onTouchEnd={e=>{
          const t=e.changedTouches[0], start=swipe.current;
          swipe.current=null;
          if(lifetime||!t||!start||period.kind==='custom')return;
          const dx=t.clientX-start.x;
          if(Math.abs(dx)>60 && Math.abs(dx)>2*Math.abs(t.clientY-start.y)) onChange(shiftPeriod(period,dx>0?-1:1,prefs));
        }}>
        {!lifetime && period.kind !== 'custom' && <button type="button" className="glass grid size-11 place-items-center rounded-full" aria-label="Previous period" onClick={() => onChange(shiftPeriod(period, -1, prefs))}><ChevronLeft className="size-5" aria-hidden /></button>}
        <button type="button" className="flex min-h-11 flex-1 items-center justify-center gap-1 text-[17px] font-semibold"
          ref={trigger} aria-label={`Change period, ${label}`} aria-expanded={open} onClick={() => setOpen(!open)}>
          {label}<ChevronDown aria-hidden className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {!lifetime && period.kind !== 'custom' && <button type="button" className="glass grid size-11 place-items-center rounded-full" aria-label="Next period" onClick={() => onChange(shiftPeriod(period, 1, prefs))}><ChevronRight className="size-5" aria-hidden /></button>}
      </div>
      {open && <>
        {onLifetime && <button type="button" aria-pressed={lifetime} className="btn" onClick={() => { onLifetime(); close(); }}>All Time</button>}
        <div className="period-options grid grid-cols-5 gap-1 rounded-full bg-chip p-1" role="radiogroup" onKeyDown={event => {
          keyboard.current = true;
          try { groupKeys(event); } finally { keyboard.current = false; }
        }} aria-label="Period length">
          {KINDS.map((k) => (
            <button key={k.value} type="button" role="radio" tabIndex={(lifetime ? k.value === 'day' : period.kind === k.value) ? 0 : -1} aria-checked={!lifetime && period.kind === k.value}
              className={`min-h-9 rounded-full px-1 text-[13px] font-semibold transition-colors ${!lifetime && period.kind === k.value ? 'bg-btn text-btn-ink' : 'text-ink2'}`}
              onClick={() => {
                if (k.value !== 'custom' && !keyboard.current) close();
                onChange(k.value === 'custom' ? customPeriod(period.start, period.end) : periodContaining(k.value, today, prefs));
              }}>
              {k.label}
            </button>
          ))}
        </div>
        {!lifetime && period.kind === 'custom' && (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2 p-1">
            <label className="flex min-w-0 flex-col gap-1"><span className="label">From</span><input type="date" className="input min-w-0 max-w-full appearance-none !px-2" value={period.start} onChange={(e) => e.target.value && onChange(customPeriod(e.target.value, period.end))} /></label>
            <label className="flex min-w-0 flex-col gap-1"><span className="label">To</span><input type="date" className="input min-w-0 max-w-full appearance-none !px-2" value={period.end} onChange={(e) => e.target.value && onChange(customPeriod(period.start, e.target.value))} /></label>
          </div>
        )}
        {!lifetime && period.kind !== 'custom' && (period.start > today || period.end < today) && (
          <button type="button" className="min-h-11 text-sm font-semibold text-accent"
            onClick={() => {
              if (period.kind !== 'custom') onChange(periodContaining(period.kind, today, prefs));
              close();
            }}>Return to current {period.kind}</button>
        )}
      </>}
    </div>
  );
}
