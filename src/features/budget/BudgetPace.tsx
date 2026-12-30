import { useMemo, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { budgetDays } from '@/domain/budgets';
import type { BudgetAssessment } from '@/domain/budgetOverview';
import { addDays, diffDays } from '@/domain/dates';

export function BudgetPace({rows,name}:{rows:BudgetAssessment[];name:(p:BudgetAssessment)=>string}) {
  const [id,setId]=useState('');
  const p=rows.find(r=>r.budget.id===id)??rows[0];
  if (!p) return null;
  return <section className="card" aria-label="Budget pace">
    <h2 className="font-bold">Budget pace</h2>
    <select aria-label="Explore budget" className="input my-2" value={p.budget.id} onChange={e=>setId(e.target.value)}>
      {rows.map(r=><option key={r.budget.id} value={r.budget.id}>{name(r)}</option>)}
    </select>
    <Curve key={p.budget.id+p.period.start} p={p}/>
  </section>;
}

function Curve({p}:{p:BudgetAssessment}) {
  const {state,today,fmt}=useLedger();
  const [cursor,select]=useState<number>();
  const data=useMemo(()=>{
    const days=budgetDays(state,p,today);
    let total=0;
    const points = [];
    for (const [date, amount] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
      total += amount;
      points.push({ day: diffDays(p.period.start, date) + 1, value: total });
    }
    return points;
  },[state,p,today]);
  const length=diffDays(p.period.start,p.period.end)+1;
  const elapsed=Math.min(length,diffDays(p.period.start,today)+1);
  const day=Math.min(cursor??elapsed,elapsed);
  const spent=data.filter(d=>d.day<=day).at(-1)?.value??0;
  const projected=p.projection?.projectedMinor;
  const min=Math.min(0,...data.map(d=>d.value));
  const max=Math.max(1,p.amountMinor,projected??0,...data.map(d=>d.value));
  const x=(i:number)=>300*i/length;
  const y=(v:number)=>100-94*(v-min)/(max-min);
  const money=(v:number)=>fmt.money(v,p.budget.currencyCode);
  if(money(0)==='••••') return null;
  if (!data.some(point => point.value !== 0)) {
    return <p className="muted text-sm">No spending yet · Limit {money(p.amountMinor)}</p>;
  }
  const label=fmt.date(addDays(p.period.start,day-1),'short')+' · '+money(spent);
  return <>
    <div className="flex justify-between gap-2 text-sm"><strong>{label}</strong><span>Limit {money(p.amountMinor)}</span></div>
    <div className="trend-plot" style={{height:122}}>
      <svg viewBox="0 0 300 108" preserveAspectRatio="none" aria-hidden>
        <path d={'M0 '+y(0)+'L300 '+y(p.amountMinor)} stroke="var(--ink2)" strokeDasharray="3 4"/>
        <path d={'M0 '+y(p.amountMinor)+'H300'} stroke="var(--line)"/>
        <path d={'M0 '+y(0)+data.map(d=>'H'+x(d.day)+'V'+y(d.value)).join('')+'H'+x(elapsed)} fill="none" stroke="currentColor" strokeWidth="2.5"/>
        {projected!==undefined && elapsed<length && <path d={'M'+x(elapsed)+' '+y(p.spentMinor)+'L300 '+y(projected)} stroke={projected>p.amountMinor?'var(--bad)':'currentColor'} strokeDasharray="5 4" strokeWidth="2"/>}
      </svg>
      <span style={{left:x(day)/3+'%',top:y(spent)*100/108+'%'}}/>
      {elapsed>1 && <input type="range" min={1} max={elapsed} value={day} aria-label="Inspect budget pace" aria-valuetext={label} onChange={e=>select(e.currentTarget.valueAsNumber)}/>}
    </div>
    <p className="muted text-sm">Even pace by this date · {money(Math.round(p.amountMinor*day/length))}</p>
    {projected!==undefined && <p className={projected>p.amountMinor?'text-bad':'text-good'}>Projected {money(projected)} · {money(Math.abs(projected-p.amountMinor))} {projected>p.amountMinor?'over':'left'}</p>}
  </>;
}
