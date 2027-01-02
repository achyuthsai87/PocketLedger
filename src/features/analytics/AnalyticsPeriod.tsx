import { useState } from 'react';
import { useLedger } from '@/app/ledger';
import { Sheet } from '@/components/ui';
import { calendarQuarter, isCalendarQuarter } from '@/domain/analytics';
import { makeDate, periodContaining, type Period } from '@/domain/dates';
import './analytics-period.css';

type Mode = 'month' | 'quarter' | 'year';

export function AnalyticsPeriod({current,apply,close}:{
  current:Period; apply:(period:Period)=>void; close:()=>void;
}) {
  const {today,prefs,fmt,state}=useLedger();
  const maxYear=Number(today.slice(0,4));
  const minYear=state.accounts.reduce((year,a)=>Math.min(year,Number(a.openingDate.slice(0,4))),Math.min(2025,maxYear));
  const anchor=current.start>today ? today : current.start;
  const [year,setYear]=useState(Number(anchor.slice(0,4)));
  const [mode,setMode]=useState<Mode>(isCalendarQuarter(current)?'quarter':current.kind==='year'?'year':'month');
  const [month,setMonth]=useState(Number(anchor.slice(5,7)));
  const lastMonth=year===maxYear?Number(today.slice(5,7)):12;
  const active= Math.min(month,lastMonth);
  const quarter=Math.ceil(active/3);
  const monthStart=makeDate(year,active,prefs.monthStartDay);
  const selected=mode==='year'?periodContaining('year',makeDate(year,1,1)):
    mode==='quarter'?calendarQuarter(year,quarter):periodContaining('month',monthStart,prefs);
  const label=mode==='year'?String(year):mode==='quarter'?'Q'+quarter+' '+year:
    fmt.date(selected.start,'monthShort')+' '+year;
  const count=mode==='year'?maxYear-minYear+1:mode==='quarter'?4:12;
  return <Sheet open title="Choose period" onClose={close}>
    {()=> <div className="ana-picker">
      <span className="pp-grab" aria-hidden/>
      <h2>Choose period</h2>
      <div className="pp-tabs">
        {(['month','quarter','year'] as const).map(m=><button key={m} aria-pressed={mode===m} onClick={()=>setMode(m)}>
          {m[0]!.toUpperCase()+m.slice(1)}
        </button>)}
      </div>
      <div className="pp-area">
        {mode!=='year' && <div className="pp-step">
          <button aria-label="Previous year" disabled={year<=minYear} onClick={()=>setYear(year-1)}>‹</button>
          <span aria-live="polite">{year}</span>
          <button aria-label="Next year" disabled={year>=maxYear} onClick={()=>setYear(year+1)}>›</button>
        </div>}
        <div key={mode} className={'pp-grid '+mode}>
          {Array.from({length:count},(_,i)=>{
            const y=minYear+i;
            const m=mode==='quarter'?i*3+1:i+1;
            const on=mode==='year'?year===y:mode==='quarter'?quarter===i+1:active===m;
            const disabled=mode==='month'?makeDate(year,m,prefs.monthStartDay)>today:mode==='quarter'&&m>lastMonth;
            return <button key={i} aria-pressed={on&&!disabled} disabled={disabled}
              ref={mode==='year'&&on?el=>{if(el) el.parentElement!.scrollTop=Math.max(0,el.offsetTop-80)}:undefined}
              onClick={()=>mode==='year'?setYear(y):setMonth(m)}>
              {mode==='year'?y:mode==='quarter'?'Q'+(i+1):fmt.date(makeDate(year,m,1),'monthShort')}
            </button>;
          })}
        </div>
      </div>
      <button className="pp-apply" disabled={selected.start>today} onClick={()=>{apply(selected);close()}}>Show {label}</button>
    </div>}
  </Sheet>;
}
