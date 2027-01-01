import {useNavigate} from 'react-router';
import {showCategory} from '../activity/categoryRoute';
import { useMemo, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { addDays, diffDays, lastMonths } from '@/domain/dates';
import { categoryTotals } from '@/domain/reports';
import { isCounted } from '@/domain/journal';
import { Sheet } from '@/components/ui';
import { activityItems } from '../transactions/items';
import { TxList } from '../transactions/TxList';

const colors=['var(--focus)','#209f93','#ee9849','#5996e8','#d16699','var(--ink2)'];

export function SpendingAtlas({currency,asOf}:{currency:string;asOf:string}) {
  const L=useLedger();
  const navigate=useNavigate();
  function purchases(id:string,start:string,end:string) {
    showCategory(id,currency,start,end);
    navigate('/transactions');
  }
  const {state,prefs,fmt}=L;
  const today=asOf<L.today?asOf:L.today;
  const [choice,pick]=useState<number>();
  const [date,open]=useState('');
  const {months,keys,peak}=useMemo(()=>{
    const sums=new Map<string,number>();
    const months=lastMonths(6,today,prefs).map(period=>{
      const end=period.end>today?today:period.end;
      const rows=categoryTotals(state,{...period,end},currency,'expense');
      let total=0,positive=0;
      for(const r of rows){
        total+=r.amountMinor;
        if(r.amountMinor<=0) continue;
        positive+=r.amountMinor;
        sums.set(r.categoryId,(sums.get(r.categoryId)??0)+r.amountMinor);
      }
      return {start:period.start,end,rows,positive,total};
    });
    return {months,keys:[...sums.keys()].sort((a,b)=>sums.get(b)!-sums.get(a)!).slice(0,5),peak:Math.max(1,...months.map(m=>m.positive))};
  },[state,today,prefs,currency]);
  const chosen=choice??months.map(m=>m.rows.length>0).lastIndexOf(true);
  const current=months[chosen<0?5:chosen]!;
  const days=useMemo(()=>{
    const map=new Map(state.entries.filter(e=>isCounted(e)&&e.date>=current.start&&e.date<=current.end).map(e=>[e.id,e.date]));
    const totals=Array<number>(diffDays(current.start,current.end)+1).fill(0);
    for(const l of state.postings){
      const d=map.get(l.entryId);
      if(!d||l.currencyCode!==currency||l.ledgerKind!=='category'||L.categoriesById.get(l.ledgerId)?.type!=='expense') continue;
      const i=diffDays(current.start,d);
      totals[i]=totals[i]!+l.amountMinor;
    }
    return totals;
  },[state,current,L.categoriesById,currency]);
  const activity=date ? activityItems(L).filter(i=>i.date===date&&i.currency===currency&&isCounted(i.entry)&&(i.kind==='expense'||i.kind==='refund'||i.extrasMinor)) : [];
  const max=Math.max(1,...days.map(Math.abs));
  const money=(v:number)=>fmt.money(v,currency);
  if(chosen<0||money(0)==='••••') return null;
  const offset=(new Date(current.start+'T12:00Z').getUTCDay()-prefs.weekStartsOn+7)%7;
  return <section className="card" aria-label="Spending by month">
    <h2 className="font-bold">Spending by month</h2>
    <p className="muted text-sm">{fmt.date(current.start,'short')} – {fmt.date(current.end,'short')}</p>
    <strong className="text-2xl tnum">{money(current.total)}</strong>
    <div className="finance-bars">
      {months.map((m,i)=><button disabled={!m.rows.length} key={m.start} aria-label={fmt.date(m.start,'month')+' spending '+money(m.total)} aria-pressed={chosen===i} onClick={()=>pick(i)}>
        <span className="stack">{[...keys,''].map((key,j)=>{
          const n=m.rows.reduce((sum,r)=>sum+((key?r.categoryId===key:!keys.includes(r.categoryId))?Math.max(0,r.amountMinor):0),0);
          return n>0 && <i key={key} title={key?L.categoriesById.get(key)?.name:'Other categories'} onClick={e=>{
            if(key && chosen===i){e.stopPropagation();purchases(key,m.start,m.end);}
          }} style={{height:n*100/peak+'%',background:colors[j]}}/>;
        })}</span>
        {fmt.date(m.start,'monthName').slice(0,3)}
      </button>)}
    </div>
    <details className="my-2">
      <summary className="cursor-pointer py-3 text-sm font-semibold">Categories · {current.rows.length}</summary>
      {current.rows.map(r=><button className="flex w-full text-left items-center gap-2 min-h-11 text-sm" key={r.categoryId} onClick={()=>purchases(r.categoryId,current.start,current.end)}>
        <i className="size-3 rounded-full" style={{background:r.amountMinor<0?'transparent':colors[keys.includes(r.categoryId)?keys.indexOf(r.categoryId):5]}}/>
        <span className="flex-1">{L.categoriesById.get(r.categoryId)?.name}</span>{money(r.amountMinor)} ›
      </button>)}
    </details>
    {months.some(m=>m.positive!==m.total)&&<p className="muted text-xs">Bars show positive categories. Totals include net credits.</p>}
    <h3 className="font-semibold">Daily spending</h3>
    <p className="muted text-xs">Darker days have larger amounts. Green shows net refunds.</p>
    <div className="day-grid">
      {Array.from({length:7},(_,i)=><span key={i}>{fmt.date(addDays(current.start,i-offset),'weekdayName').slice(0,2)}</span>)}
      {days.map((v,i)=>{
        const d=addDays(current.start,i);
        return <button disabled={!v} key={d} aria-label={fmt.date(d)+' · '+money(v)} onClick={()=>open(d)}
          style={{gridColumnStart:i===0?offset+1:undefined,background:'color-mix(in srgb, var('+(v<0?'--good':'--focus')+') '+(v?12+36*Math.sqrt(Math.abs(v)/max):0)+'%, var(--field))'}}>{Number(d.slice(-2))}</button>;
      })}
    </div>
    {date && <Sheet open title={fmt.date(date)+' activity'} onClose={()=>open('')}>
      {activity.length ? <TxList items={activity}/> : <p>No activity.</p>}
    </Sheet>}
  </section>;
}
