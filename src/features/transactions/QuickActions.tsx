import { quickFeedback } from '@/app/haptics';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight, ScanLine, Plus } from 'lucide-react';
import { useLedger } from '@/app/ledger';
import { useUI, type SheetSpec } from '@/app/ui';
import { SheetOpen } from '@/app/sheetOpen';
import { useModalLayer } from '@/app/modalLayer';
import { useBackDismiss } from '@/app/backDismiss';

import { requestCamera } from './receiptStream';

const options = [
  ['expense', 'Expense', ArrowUpRight,-122,52],
  ['income', 'Income', ArrowDownLeft,-50,128],
  ['transfer', 'Transfer', ArrowLeftRight,50,128],
  ['scan', 'Scan receipt', ScanLine,122,52],
] as const;
type Mode = typeof options[number][0];
type Anchor = Extract<SheetSpec,{kind:'quick'}>['anchor'];

export function QuickActions({anchor,onClose}:{anchor?:Anchor;onClose:()=>void}) {
  const {settings,base,state}=useLedger();
  const {openSheet}=useUI();
  const open=useContext(SheetOpen);
  const systemReduce=useReducedMotion();
  const reduce=settings.reducedMotion==='reduce'||systemReduce;
  const panel=useRef<HTMLDivElement>(null);

  useModalLayer(panel,open,onClose);
  useBackDismiss(open,onClose);
  const [highlight,setHighlight]=useState('');
  const [size,resize]=useState(()=>({w:window.innerWidth,h:window.innerHeight}));
  useLayoutEffect(()=>{
    const update=()=>resize({w:window.innerWidth,h:window.innerHeight});
    window.addEventListener('resize',update);
    return ()=>window.removeEventListener('resize',update);
  },[]);
  // Mirror the fan below toolbar buttons and keep its outer labels on screen.
  const above=(anchor?.y??size.h)>=size.h/2;
  const scale=Math.min(1,(size.w-96)/244);
  const margin=122*scale+48;
  const x=Math.max(margin,Math.min(size.w-margin,anchor?.x??size.w/2));
  const y=Math.max(38,Math.min(size.h-38,anchor?.y??size.h-52));
  const direction=above?-1:1;
  const [restart,setRestart]=useState<{id:number;x:number;y:number}>();
  const selected=options.find(([mode])=>mode===highlight);

  function choose(mode:Mode) {
    quickFeedback('choose');
    if(mode==='scan') return openSheet({kind:'scan',camera:requestCamera()});
    if(!state.accounts.some(a=>!a.isArchived && (settings.tracking?.mode!=='separate'||a.currencyCode===base)))
      return openSheet({kind:'account'});
    openSheet({kind:'entry',init:{mode,accountId:anchor?.accountId}});
  }

  // Track the original pointer even after the modal makes the dock inert.
  useLayoutEffect(()=>{
    const pointer=restart??anchor?.pointer;
    if(!open || !pointer) return;
    const {id,x:startX,y:startY}=pointer;
    const origin=restart?{x,y}:anchor??pointer;
    let moved=false, last='';
    function track(e:PointerEvent){
      if(Math.hypot(e.clientX-startX,e.clientY-startY)>10) moved=true;
      if(!moved) return '';
      const dx=e.clientX-origin.x, dy=(e.clientY-origin.y)*direction;
      const distance=Math.hypot(dx,dy);
      if(distance<50 || dy < -25) return '';
      const angle=Math.atan2(dy,dx)*180/Math.PI;
      const target=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-shortcut]');
      if(target && panel.current?.contains(target)) return target.dataset.shortcut!;
      return angle>135||angle< -90?'expense':angle>90?'income':angle>45?'transfer':'scan';
    }
    function move(e:PointerEvent){
      if(e.pointerId!==id) return;
      const next=track(e);
      if(next && next!==last) quickFeedback('move');
      last=next;
      setHighlight(next);
    }
    function finish(e:PointerEvent){
      if(e.pointerId!==id) return;
      cleanup();
      if(e.type==='pointercancel') return onClose();
      const target=track(e);
      if(target) panel.current?.querySelector<HTMLButtonElement>('[data-shortcut="'+target+'"]')?.click();
      else if(moved || restart) onClose();
    }
    function cleanup(){
      window.removeEventListener('pointermove',move,true);
      window.removeEventListener('pointerup',finish,true);
      window.removeEventListener('pointercancel',finish,true);
    }
    window.addEventListener('pointermove',move,true);
    window.addEventListener('pointerup',finish,true);
    window.addEventListener('pointercancel',finish,true);
    return cleanup;
  },[anchor,open,onClose,direction,restart,x,y]);

  const spring=reduce?{duration:0}:{duration:.38,ease:[.3,1.45,.5,1] as const};
  return createPortal(<AnimatePresence>
    {open && <motion.div data-overlay className="quick-layer" ref={panel} role="dialog" aria-label="Quick actions" aria-modal="true" tabIndex={-1} initial={{opacity:0}} animate={{opacity:1}}
      exit={{opacity:0}} transition={{duration:reduce?0:.2}} onContextMenu={e=>e.preventDefault()}>
      <div className="quick-shade" onClick={onClose}/>
      <div
        className="quick-popup" style={{left:x,top:y}}>
        {Math.abs(above?y:size.h-y)>260 && <div className="quick-hint" aria-live="polite" style={above?{bottom:188}:{top:202}}>
          <b>{selected?.[1]??'Quick actions'}</b>
          <span>{selected?'Release to open':'Slide to choose'}</span>
        </div>}
        {options.map(([mode,label,Icon,dx,dy])=><motion.button type="button" key={mode}
          data-shortcut={mode} data-highlight={highlight===mode}
          initial={reduce?false:{scale:.3,x:0,y:0}} animate={{scale:1,x:dx*scale,y:dy*direction}}
          exit={reduce?{opacity:0}:{scale:.3,x:0,y:0}} transition={spring}
          onClick={()=>choose(mode)}>
          <i><Icon aria-hidden size={26}/></i><span>{label}</span>
        </motion.button>)}
        <button type="button" aria-label="Cancel" className="quick-close" onClick={e=>{if(e.detail===0) onClose()}}
          onPointerDown={e=>{
            if(!e.isPrimary || e.button!==0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setRestart({id:e.pointerId,x:e.clientX,y:e.clientY});
          }}>
          <motion.span initial={reduce?false:{rotate:0}} animate={{rotate:45}} exit={{rotate:reduce?45:0}} transition={spring}>
            <Plus aria-hidden size={28}/>
          </motion.span>
        </button>
      </div>
    </motion.div>}
  </AnimatePresence>,document.body);
}
