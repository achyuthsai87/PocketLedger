import { useMemo, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { lastMonths } from '@/domain/dates';
import { wealthHistory } from '@/domain/history';
import { cashFlowSeries } from '@/domain/reports';

export function BalanceLens({flow}:{flow:boolean}) {
  const {state,base,today,prefs,fmt}=useLedger();
  const [index,pick]=useState<number>();
  const data=useMemo(()=>{
    const periods=lastMonths(6,today,prefs).map(p=>({...p,end:p.end>today?today:p.end}));
    return flow ? cashFlowSeries(state,periods,base).map(p=>({
      date:p.period.end,value:p.netCashFlow,a:p.income,b:p.spending
    })) : wealthHistory(state,periods,base,today).map(p=>({
      date:p.asOf,value:p.netWorth,a:p.assets,b:p.liabilities
    }));
  },[state,base,today,prefs,flow]);
  const last=data.length-1;
  const active=index===undefined||index>last?last:index;
  const row=data[active];
  const money=(v:number)=>fmt.money(v,base);
  if (!row) return <p>No history yet.</p>;
  if (money(0)==='••••') return <p>Show amounts to explore history.</p>;
  const values=data.map(r=>r.value);
  const low=Math.min(...values), high=Math.max(...values);
  const bars=data.flatMap(r=>[r.a,r.b]);
  const floor=Math.min(0,...bars);
  const scale=Math.max(1,Math.max(0,...bars)-floor);
  const zero=-100*floor/scale;
  const x=(i:number)=>last?300*i/last:150;
  const y=(v:number)=>high===low?50:95-85*(v-low)/(high-low);
  const path=data.map((r,i)=>(i?'L':'M')+x(i)+' '+y(r.value)).join(' ');
  return <div className="spend-explorer">
    <p className="muted text-sm">{flow?'Net cash flow through':'Net worth on'} {fmt.date(row.date)}</p>
    <strong className="tnum break-words">{money(row.value)}</strong>
    {flow ? <div className="finance-bars">
      {data.map((r,i)=><button key={r.date} aria-pressed={i===active} aria-label={fmt.date(r.date)+' net '+money(r.value)} onClick={()=>pick(i)}>
        <span className="paired-bars" style={{backgroundPosition:"center "+(100-zero)+"%"}}>{[r.a,r.b].map((v,j)=><i key={j} style={{height:Math.abs(v)*100/scale+'%',bottom:(zero+Math.min(v,0)*100/scale)+'%'}}/>)}</span>
        {fmt.date(r.date,'short')}
      </button>)}
    </div> : <div className="trend-plot">
      <svg viewBox="0 0 300 108" preserveAspectRatio="none" aria-hidden>
        <path d={path+' L'+x(last)+' 105H'+x(0)+'Z'} fill="currentColor" opacity=".12"/>
        <path d={path} stroke="currentColor" fill="none" strokeWidth="3" strokeLinejoin="round"/>
        <path d={'M'+x(active)+' 0V105'} stroke="currentColor" strokeDasharray="3 4"/>
      </svg>
      <span style={{left:x(active)/3+'%',top:y(row.value)*100/108+'%'}}/>
      {last>0 && <input type="range" aria-label="Explore net worth" aria-valuetext={fmt.date(row.date)+' '+money(row.value)} min={0} max={last} value={active} onChange={e=>pick(e.currentTarget.valueAsNumber)}/>}
    </div>}
    {!flow && last>0 && <div className="flex justify-between text-xs muted mb-3">
      <span>{fmt.date(data[0]!.date,'short')}</span>
      <span>{fmt.date(data[last]!.date,'short')}</span>
    </div>}
    <div className="flex flex-wrap justify-between gap-2 text-sm"><span className="text-good">{flow?'Income':'Assets'} {money(row.a)}</span><span className="text-accent">{flow?'Expenses':'Liabilities'} {money(row.b)}</span></div>
  </div>;
}
