import { useRef, useState, type ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { updateTools, useTools } from '@/app/deviceTools';
import { useUI } from '@/app/ui';

const badges=['☕','🍕','🛒','🏠','🚆','🚙','✈️','🎬','💊','📦','💳','💼'];
export function MerchantBadge({name,children}:{name:string;children:ReactNode}){
  const {merchantBadges}=useTools();
  const {toast}=useUI();
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const key=name.trim().toLowerCase();
  const initials=name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase();
  const saved=merchantBadges?.[key];
  const current=typeof saved==='string'?saved:'';
  function save(icon:string){
    const next={...merchantBadges};
    if(icon) next[key]=icon;
    else delete next[key];
    try {
      updateTools({merchantBadges:next});
      setOpen(false);
      trigger.current?.focus({preventScroll:true});
    } catch {toast('Could not save icon on this device.',{tone:'error'});}
  }
  return <>
    <button ref={trigger} className="tx-avatar" aria-label={'Change icon for '+name} aria-expanded={open} onClick={()=>setOpen(!open)}>
      {current||initials}<span><Pencil size={13} aria-hidden/></span>
    </button>
    {children}
    {open && <div role="group" aria-label="Choose icon" className="merchant-editor">
      {[...badges,''].map(icon=><button key={icon} aria-label={icon||'Initials'} aria-pressed={current===icon} onClick={()=>save(icon)}>{icon||initials}</button>)}
      <small className="muted col-span-full">Applies to this name on this device.</small>
    </div>}
  </>;
}
