import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight, ScanLine, Plus } from 'lucide-react';
import { useLedger } from '@/app/ledger';
import { useUI, type SheetSpec } from '@/app/ui';
import { SheetOpen } from '@/app/sheetOpen';
import { useModalLayer } from '@/app/modalLayer';
import { useBackDismiss } from '@/app/backDismiss';
import { usePullDown } from '@/components/usePullDown';
import { requestCamera } from './receiptStream';

const options = [
  ['expense', 'Expense', ArrowUpRight],
  ['income', 'Income', ArrowDownLeft],
  ['transfer', 'Transfer', ArrowLeftRight],
  ['scan', 'Scan receipt', ScanLine],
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
  const body=usePullDown(panel,open,onClose);
  useModalLayer(panel,open,onClose);
  useBackDismiss(open,onClose);
  const [highlight,setHighlight]=useState('');
  const [size,resize]=useState(()=>({w:window.innerWidth,h:window.innerHeight}));
  useLayoutEffect(()=>{
    const update=()=>resize({w:window.innerWidth,h:window.innerHeight});
    window.addEventListener('resize',update);
    return ()=>window.removeEventListener('resize',update);
  },[]);
  const x=Math.max(32,Math.min(size.w-32,anchor?.x??size.w/2));
  const y=Math.max(32,Math.min(size.h-32,anchor?.y??size.h-48));
  const above=y>=size.h/2;
  const width=Math.min(288,size.w-32);
  const left=Math.max(16,Math.min(size.w-width-16,x-width/2));
  const room=(above?y:size.h-y)-52;
  const position=above?{bottom:size.h-y+38}:{top:y+38};

  function choose(mode:Mode) {
    if(mode==='scan') return openSheet({kind:'scan',camera:requestCamera()});
    if(!state.accounts.some(a=>!a.isArchived && (settings.tracking?.mode!=='separate'||a.currencyCode===base)))
      return openSheet({kind:'account'});
    openSheet({kind:'entry',init:{mode}});
  }

  // The original button becomes inert while the modal is up. Follow that
  // pointer at window level and hit-test the visible rows, even under capture.
  useLayoutEffect(()=>{
    const pointer=anchor?.pointer;
    if(!open||pointer===undefined) return;
    let moved=false;
    const hit=(e:PointerEvent)=>{
      const el=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLButtonElement>('[data-shortcut]');
      return el && panel.current?.contains(el)?el:undefined;
    };
    function move(e:PointerEvent){
      if(e.pointerId!==pointer) return;
      if(Math.hypot(e.clientX-x,e.clientY-y)>32) moved=true;
      setHighlight(hit(e)?.dataset.shortcut??'');
    }
    function finish(e:PointerEvent){
      if(e.pointerId!==pointer) return;
      cleanup();
      setHighlight('');
      if(e.type==='pointercancel') return;
      const target=hit(e);
      if(target) target.click();
      else if(moved && Math.hypot(e.clientX-x,e.clientY-y)>32) onClose();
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
  },[anchor,open,onClose,x,y]);

  const instant={duration:0};
  const spring={type:'spring' as const,stiffness:470,damping:34,mass:.85};
  return createPortal(<AnimatePresence>
    {open && <motion.div data-overlay className="quick-layer" initial={{opacity:0}} animate={{opacity:1}}
      exit={{opacity:0}} transition={reduce?instant:{duration:.16}}>
      <div className="quick-shade" data-tracking={!!highlight} onClick={onClose}/>
      <div ref={panel} role="dialog" aria-label="Quick actions" aria-modal="true" tabIndex={-1}
        className="quick-popup" style={{...position,width,left}}>
        <motion.div ref={body} className="quick-list" style={{maxHeight:room,transformOrigin:(x-left)+'px '+(above?'calc(100% + 38px)':'-38px')}}
          initial={reduce?false:{scale:.35,opacity:0}} animate={{scale:1,opacity:1}}
          exit={{scale:reduce?1:.85,opacity:0}} transition={reduce?instant:spring}>
          {options.map(([mode,label,Icon],i)=><motion.button type="button" key={mode}
            data-shortcut={mode} data-highlight={highlight===mode}
            initial={reduce?false:{opacity:0,y:above?10:-10}} animate={{opacity:1,y:0}}
            transition={reduce?instant:{duration:.15,delay:.03*(above?3-i:i)}}
            onClick={()=>choose(mode)}>
            <Icon aria-hidden/>{label}
          </motion.button>)}
        </motion.div>
        <motion.button type="button" aria-label="Cancel" className="quick-close glass-tint"
          style={{left:x-left-26,...(above?{top:'calc(100% + 12px)'}:{bottom:'calc(100% + 12px)'})}}
          initial={reduce?false:{rotate:0}} animate={{rotate:45}} exit={{rotate:reduce?45:0}}
          transition={reduce?instant:spring} onClick={onClose}><Plus aria-hidden size={28}/></motion.button>
      </div>
    </motion.div>}
  </AnimatePresence>,document.body);
}
