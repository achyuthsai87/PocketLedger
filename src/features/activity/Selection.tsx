import {Actions} from './Actions';
import { useState } from 'react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import {TxList} from '../transactions/TxList';
import {RowActions} from './Actions';
import { getDb } from '@/data/db';
import { markCleared } from '@/data/repo';
import { listTotals, type ActivityItem } from '../transactions/items';

export function Selection({items,onClose,initial}:{initial:string;items:ActivityItem[];onClose:()=>void}) {
  const {fmt,today}=useLedger();
  const {confirm,toast}=useUI();
  const [selected,set]=useState(new Set(initial?[initial]:[]));
  const [busy,lock]=useState(false);

  const rows=items.filter(i=>selected.has(i.key));
  const pending=rows.filter(i=>i.pending).map(i=>i.entry.id);
  async function clear() {
    if(busy||!pending.length) return;
    lock(true);
    try {
      if(!await confirm({title:'Clear pending entries?',message:pending.length+' pending entries will count toward posted balances.',confirmLabel:'Mark as cleared'})) return;
      const count=await markCleared(getDb(),pending);
      toast(count+' cleared');
      onClose();
    } catch {toast('Could not clear entries.',{tone:'error'});}
    finally {lock(false);}
  }
  function toggle(key:string){ if(busy)return; const next=new Set(rows.map(i=>i.key));if(!next.delete(key))next.add(key);set(next) }
  return <div role="dialog" aria-label="Select transactions" onKeyDown={e=>{if(e.key==='Escape')onClose()}}>
    <div className="activity-bulk">
    <button className="chip" onClick={()=>set(rows.length===items.length?new Set():new Set(items.map(i=>i.key)))}>{rows.length===items.length?'Deselect all':'Select all '+items.length}</button>
    <strong>{rows.length} selected</strong>
    {Array.from(new Set(rows.map(i=>i.currency))).map(c=>{
      const t=listTotals(rows.filter(i=>i.currency===c),today);
      return t && <p key={c} className="text-sm">{c} · Posted through today<br/><span>In {fmt.money(t.inMinor,c)}</span> <span>Spent {fmt.money(t.spentMinor,c)}</span> <span>Moved {fmt.money(t.movedMinor,c)}</span></p>;
    })}
    <Actions key={JSON.stringify([...selected])} rows={rows} done={onClose}/>
    {pending.length>0 && <button className="btn btn-primary w-full" disabled={busy} onClick={()=>void clear()}>Clear {pending.length} pending</button>}
</div>
  <RowActions.Provider value={{selected,select:toggle,expand:()=>{},expanded:'',similar:()=>{}}}>
    <TxList items={items} hideTime hideDailyNet pageKey="activity"/>
  </RowActions.Provider>
  </div>;
}
