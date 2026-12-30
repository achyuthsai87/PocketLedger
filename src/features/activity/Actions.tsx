import {createContext, useState} from 'react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { getDb } from '@/data/db';
import { editActivity, type ActivityEdit } from '@/data/activityEdits';
import type { ActivityItem } from '../transactions/items';

export const RowActions=createContext<null | {
  selected?:Set<string>;
  select:(key:string)=>void;
  expand:(key:string)=>void;
  expanded:string;
  similar:(item:ActivityItem)=>void;
}>(null);

export function Actions({rows,done}:{rows:ActivityItem[];done:()=>void}){
  const {state}=useLedger();
  const {toast}=useUI();
  const [mode,setMode]=useState('');
  const [tags,setTags]=useState('');
  const [category,choose]=useState('');
  const [busy,lock]=useState(false);
  const [error,fail]=useState('');
  if(!rows.length) return null;
  const income=rows[0]!.entry.kind==='income';
  const eligible=rows.every(r=>r.categoryIds.length===1 && (income?r.entry.kind==='income':['expense','refund'].includes(r.entry.kind)));
  const reviewed=rows.every(r=>r.entry.reviewed);
  async function apply(edit:ActivityEdit){
    if(busy)return;
    lock(true);
    try {
      await editActivity(getDb(),rows.map(r=>r.entry),edit);
      toast(rows.length===1?'Transaction updated':rows.length+' transactions updated');
      done();
    } catch(e){fail(e instanceof Error?e.message:'Could not save changes.');}
    finally {lock(false);}
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-2">
    <div className="flex flex-wrap gap-1">
      {(eligible ? ['Category','Tags'] : ['Tags']).map(v=><button key={v} className="chip" aria-pressed={mode===v} onClick={()=>{setMode(mode===v?'':v);fail('');}}>{v}</button>)}
      <button className="chip" onClick={()=>void apply({kind:'review',reviewed:!reviewed})}>{reviewed?'Unreview':'Mark reviewed'}</button>
    </div>
    {mode==='Category' && eligible && <div className="flex gap-1">
      <select className="input min-w-0 flex-1" aria-label="New category" value={category} onChange={e=>choose(e.target.value)}>
        <option value="">Choose category</option>
        {state.categories.filter(c=>!c.isArchived&&c.type===(income?'income':'expense')).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <button disabled={!category} className="btn btn-primary" onClick={()=>void apply({kind:'category',id:category})}>Apply</button>
    </div>}
    {mode==='Tags' && <div className="flex gap-1">
      <input className="input min-w-0 flex-1" aria-label="Tags to change" placeholder="Tags, comma separated" value={tags} onChange={e=>setTags(e.target.value)}/>
      <button className="btn" onClick={()=>void apply({kind:'remove',tags})}>Remove</button>
      <button className="btn btn-primary" onClick={()=>void apply({kind:'add',tags})}>Add</button>
    </div>}
    {error && <p role="alert" className="text-bad text-sm">{error}</p>}
  </fieldset>;
}
