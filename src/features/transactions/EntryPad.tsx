import { useEffect, type ReactNode } from 'react';
import './keypad.css';
import { currencyExponent } from '@/domain/money';
import { Sheet } from '@/components/ui';

type Props = {
  title:string; mode:string; currency:string; locale:string; amount:string;
  setAmount:(value:string)=>void; types:ReactNode; children:ReactNode; chips:ReactNode;
  error?:string; busy:boolean; dirty:boolean; cancel:()=>void; details:()=>void;
  action:string; save:(another:boolean)=>void; another:boolean; summary:string;
};

export function EntryPad(p:Props) {
  const digits=currencyExponent(p.currency);
  const [integer,fraction]=p.amount.split(/[.,]/);
  const format=new Intl.NumberFormat(p.locale,{style:'currency',currency:p.currency,
    minimumFractionDigits:fraction?.length??0,maximumFractionDigits:Math.max(digits,fraction?.length??0)});
  const point=new Intl.NumberFormat(p.locale).formatToParts(1.1).find(t=>t.type==='decimal')?.value??'.';
  const display=format.format(Number(p.amount.replace(',','.')));
  const shown=fraction===''?display.replace(/(\p{N})(\P{N}*)$/u,'$1'+point+'$2'):display;
  function press(key:string) {
    if(p.busy) return;
    if(key==='Backspace') return p.setAmount(p.amount.slice(0,-1));
    if(key==='.'||key===',') {
      if(digits && fraction===undefined) p.setAmount((p.amount||'0')+(point===','?',':'.'));
      return;
    }
    if(!/^\d$/.test(key) || (fraction!==undefined ? fraction.length>=digits : (integer?.length??0)>=7)) return;
    p.setAmount(p.amount==='0'?key:p.amount+key);
  }
  useEffect(()=>{
    function type(e:KeyboardEvent){
      if(e.ctrlKey||e.altKey||e.metaKey||!(e.target instanceof HTMLElement)||
        !e.target.closest('[role=dialog]:has(.ledger-pad)')||e.target.closest('input,textarea,select')||
        !/^(?:[0-9.,]|Backspace)$/.test(e.key)) return;
      e.preventDefault();
      press(e.key);
    }
    document.addEventListener('keydown',type);
    return ()=>document.removeEventListener('keydown',type);
  });
  return <Sheet open title={p.title} entry="form" dirty={p.dirty} busy={p.busy} onClose={p.cancel}>
    {close=><main className="ledger-pad" data-mode={p.mode}>
      <section className="top">
        <div className="bar">
          <button type="button" aria-label="Cancel" onClick={close}>✕</button>
          {p.types}
          <button type="button" aria-label="Details" onClick={p.details}>⋯</button>
        </div>
        <div className="mid">
          <output aria-label="Amount" style={{fontSize: `min(${p.amount.length>7?48:64}px,${151/Math.max(shown.length,1)}cqi)`}}>{shown}</output>
          {p.children}
          {p.summary && <button type="button" className="text-xs" onClick={p.details}>{p.summary}</button>}
        </div>
        <div className="chips">{p.chips}</div>
      </section>
      {p.error && <p role="alert" className="px-4 pt-2 text-center text-sm text-bad">{p.error}</p>}
      <div className="pad" role="group" aria-label="Keypad">
        {['1','2','3','4','5','6','7','8','9','.','0','Backspace'].map(key=>
          <button type="button" key={key} disabled={p.busy||(!digits&&key==='.')} aria-label={key==='Backspace'?'Delete':undefined}
            onClick={()=>press(key)}>{key==='Backspace'?'⌫':key==='.'?point:key}</button>)}
      </div>
      <div className="act">
        {p.another && <button type="button" aria-label="Save and add another" disabled={p.busy} onClick={()=>p.save(true)}>+ New</button>}
        <button type="button" disabled={p.busy} onClick={()=>p.save(false)}>{p.busy?'Saving…':p.action}</button>
      </div>
    </main>}
  </Sheet>;
}

export function PadSegment<T extends string>({value,options,onChange,label}:{
  value:T; options:{value:T;label:ReactNode}[]; onChange:(value:T)=>void; label:string;
}){
  return <nav className="seg" role="radiogroup" aria-label={label}>
    {options.map(o=><button key={o.value} type="button" role="radio" className={value===o.value?'on':''}
      aria-checked={value===o.value} onClick={()=>onChange(o.value)}>{o.label}</button>)}
  </nav>;
}
