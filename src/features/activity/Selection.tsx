import {Actions} from './Actions';
import { useState, useLayoutEffect } from 'react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import {TxList} from '../transactions/TxList';
import {RowActions} from './Actions';
import { getDb } from '@/data/db';
import { Trash2, Ellipsis } from 'lucide-react';
import { Sheet } from '@/components/ui';
import { useBackDismiss } from '@/app/backDismiss';
import { deleteActivity } from '@/data/activityEdits';
import { addMinor } from '@/domain/money';
import { restoreEntries, markCleared } from '@/data/repo';
import { listTotals, type ActivityItem } from '../transactions/items';

export function Selection({items,onClose,initial,refunds}:{refunds:Map<string,number>;initial:string;items:ActivityItem[];onClose:()=>void}) {
  const {fmt,today}=useLedger();
  const {confirm,toast}=useUI();
  const [selected,set]=useState(new Set(initial?[initial]:[]));
  const [busy,lock]=useState(false);

  const [more,show]=useState(false);
  useBackDismiss(true,onClose,busy);
  useLayoutEffect(()=>{
    const row=document.querySelector<HTMLElement>('.selecting [aria-checked=true]');
    if(row){
      row.focus({preventScroll:true});
      row.scrollIntoView({block:'nearest'});
    }
  },[]);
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
  async function remove(){
    if(busy||!rows.length)return;
    lock(true);
    try{
      if(!await confirm({title:'Delete '+rows.length+' selected?',message:'Transfers are removed from both accounts. You can restore these entries from Recently deleted.',confirmLabel:'Delete',danger:true}))return;
      const ids=await deleteActivity(getDb(),rows.map(r=>r.entry));
      onClose();
      toast(ids.length+' deleted',{action:{label:'Undo',run:()=>restoreEntries(getDb(),ids)}});
    }catch(e){toast(e instanceof Error?e.message:'Could not delete selection.',{tone:'error'});}
    finally{lock(false);}
  }
  return <div role="dialog" aria-label="Select transactions" className="activity-body selecting">
    <header className="selection-header">
      <button disabled={busy} onClick={onClose}>Cancel</button>
      <strong aria-live="polite">{rows.length} selected</strong>
      <div>
        <button aria-label="Delete" disabled={!rows.length||busy} onClick={()=>void remove()}><Trash2 size={22}/></button>
        <button aria-label="More options" disabled={busy} onClick={()=>show(true)}><Ellipsis size={22}/></button>
      </div>
      {Array.from(new Set(rows.map(i=>i.currency))).map(c=>{
        // Count a linked refund once even when both rows are checked.
        const group=rows.filter(i=>i.currency===c);
        const purchases=group.filter(i=>i.kind==='expense'&&!i.pending&&i.date<=today);
        const linked=new Set(purchases.map(i=>i.key));
        const t=listTotals(group.filter(i=>!i.entry.refundOfId||!linked.has(i.entry.refundOfId)),today);
        if(!t)return <p key={c}>No posted transactions in {c}</p>;
        const spent=purchases.reduce((n,i)=>addMinor(n,-(refunds.get(i.key)??0)),t.spentMinor);
        return <p key={c}>{group.some(i=>i.pending||i.date>today) && 'Posted through today · '}{[purchases.length||spent?'Spent after refunds '+fmt.money(spent,c):'',t.inMinor?'In '+fmt.money(t.inMinor,c):'',t.movedMinor?'Moved '+fmt.money(t.movedMinor,c):''].filter(Boolean).join(' · ')}</p>;
      })}
    </header>
    <Sheet open={more} title="Selection options" onClose={()=>show(false)}>
      <div className="space-y-3">
        <button className="chip" onClick={()=>{set(rows.length===items.length?new Set():new Set(items.map(i=>i.key)));show(false)}}>{rows.length===items.length?'Deselect all':'Select all '+items.length}</button>
        <Actions bulk key={JSON.stringify([...selected])} rows={rows} done={onClose}/>
        {pending.length>0 && <button className="btn btn-primary w-full" disabled={busy} onClick={()=>void clear()}>Clear {pending.length} pending</button>}
      </div>
    </Sheet>
    <RowActions.Provider value={{selected,select:toggle,expand:()=>{},expanded:'',similar:()=>{},refunds}}>
      <TxList items={items} hideTime hideDailyNet pageKey="activity"/>
    </RowActions.Provider>
  </div>;
}
