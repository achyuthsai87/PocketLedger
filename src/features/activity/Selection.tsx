import {Actions} from './Actions';
import { useState } from 'react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Sheet } from '@/components/ui';
import { getDb } from '@/data/db';
import { markCleared } from '@/data/repo';
import { listTotals, type ActivityItem } from '../transactions/items';

export function Selection({items,onClose,initial}:{initial:string;items:ActivityItem[];onClose:()=>void}) {
  const {fmt,today}=useLedger();
  const {confirm,toast}=useUI();
  const [selected,set]=useState(new Set(initial?[initial]:[]));
  const [busy,lock]=useState(false);
  const [limit,more]=useState(60);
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
  return <Sheet open busy={busy} title="Select transactions" onClose={onClose} footer={<>
    <strong>{rows.length} selected</strong>
    {Array.from(new Set(rows.map(i=>i.currency))).map(c=>{
      const t=listTotals(rows.filter(i=>i.currency===c),today);
      return t && <p key={c} className="text-sm">{c} · Posted through today · In {fmt.money(t.inMinor,c)} · Spent {fmt.money(t.spentMinor,c)} · Moved {fmt.money(t.movedMinor,c)}</p>;
    })}
    <Actions key={JSON.stringify([...selected])} rows={rows} done={onClose}/>
    {pending.length>0 && <button className="btn btn-primary w-full" disabled={busy} onClick={()=>void clear()}>Clear {pending.length} pending</button>}
  </>}>
    <button className="chip" onClick={()=>set(rows.length===items.length?new Set():new Set(items.map(i=>i.key)))}>{rows.length===items.length?'Deselect all':'Select all '+items.length}</button>
    {[...items.filter(i=>i.key===initial),...items.filter(i=>i.key!==initial)].slice(0,limit).map(i=><label key={i.key} className="flex min-h-14 items-center gap-3">
      <input type="checkbox" checked={selected.has(i.key)} onChange={()=>{const next=new Set(selected);if(!next.delete(i.key))next.add(i.key);set(next);}}/>
      <span className="min-w-0 flex-1 truncate">{i.title}<small className="muted block">{fmt.date(i.date)}{i.pending?' · Pending':''}</small></span>
      {i.sign}{fmt.money(i.amountMinor,i.currency)}
    </label>)}
    {items.length>limit && <button className="btn" onClick={()=>more(limit+60)}>Show more</button>}
  </Sheet>;
}
