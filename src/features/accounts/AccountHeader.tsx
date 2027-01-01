import { groupKeys } from '@/components/groupKeys';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useUI } from '@/app/ui';
import { useBackDismiss } from '@/app/backDismiss';
import { quickFeedback } from '@/app/haptics';
import { BackButton } from '@/components/ui';
import { useAmountFit } from '@/components/useAmountFit';
import { ACCOUNT_TYPES, type Account } from '@/domain/types';
import { requestCamera } from '../transactions/receiptStream';
import './account-screen.css';

export function AccountHeader({ account, amount, label, pay }: {
  account: Account; amount: string; label: string; pay: () => void;
}) {
  const { openSheet } = useUI();
  const [open, setOpen] = useState(false);
  const [selected, select] = useState(-1);
  const menu = useRef<HTMLDivElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const gesture = useRef<{id:number; x:number; y:number; held:boolean} | null>(null);
  const skipClick = useRef(false);
  const focusMenu = useRef(false);
  useLayoutEffect(() => {
    if (!open || !focusMenu.current) return;
    focusMenu.current = false;
    menu.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [open]);
  const fit = useAmountFit<HTMLDivElement>(amount);
  const accountId = account.id;
  const liability = ACCOUNT_TYPES[account.accountType].liability;
  const entry = (mode: 'expense' | 'income' | 'refund') => openSheet({kind:'entry', init:{mode, accountId}});
  const actions = [
    { icon:'💳', name: liability ? 'New charge' : 'New expense', run: () => entry('expense') },
    liability ? { icon:'✅', name:'Pay off', run: pay } : { icon:'💰', name:'Income', run: () => entry('income') },
    { icon:'↩️', name:'Refund', run: () => entry('refund') },
    { icon:'🧾', name:'Scan receipt', run: () => openSheet({kind:'scan', camera:requestCamera(), accountId}) },
  ];
  function close() {
    window.clearTimeout(timer.current);
    gesture.current = null;
    if (menu.current?.contains(document.activeElement)) plus.current?.focus({ preventScroll: true });
    setOpen(false);
    select(-1);
  }
  useBackDismiss(open, close);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  function hit(x: number, y: number) {
    const panel = menu.current;
    if (!panel) return -1;
    // The spring scales around the top right. Hit-test the final layout
    // so a quick slide during the animation always selects the same row.
    const rect = panel.getBoundingClientRect();
    const left = rect.right - panel.offsetWidth;
    return Array.from(panel.querySelectorAll('button')).findIndex(button => {
      const x0 = left + button.offsetLeft;
      const y0 = rect.top + button.offsetTop - panel.scrollTop;
      return x >= x0 && x < x0 + button.offsetWidth &&
        y >= Math.max(rect.top, y0) && y < Math.min(rect.top + panel.clientHeight, y0 + button.offsetHeight);
    });
  }
  function choose(i: number) {
    close();
    actions[i]?.run();
  }
  return <header className="account-head" onKeyDown={e => {
    if (e.key === 'Escape' && open) { e.preventDefault(); close(); }
  }}>
    <div className="account-bar">
      <BackButton back="/accounts" compact />
      <h1>{account.name}</h1>
      {account.isArchived ? <span/> : <button ref={plus} className="account-plus" aria-label={'Add to ' + account.name}
        aria-expanded={open} aria-controls="account-actions"
        onContextMenu={e=>e.preventDefault()}
        onPointerDown={e=>{
          if (!e.isPrimary || e.button !== 0 || gesture.current) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          skipClick.current = false;
          const press = {id:e.pointerId,x:e.clientX,y:e.clientY,held:false};
          gesture.current = press;
          if (!open) timer.current = window.setTimeout(()=>{
            if (gesture.current !== press) return;
            press.held = true;
            skipClick.current = true;
            quickFeedback('open');
            setOpen(true);
          },300);
        }}
        onPointerMove={e=>{
          const press = gesture.current;
          if (!press || press.id !== e.pointerId) return;
          if (!open) {
            if (!press.held && Math.hypot(e.clientX-press.x,e.clientY-press.y)>12) {
              skipClick.current = true;
              close();
            }
            return;
          }
          const index = hit(e.clientX,e.clientY);
          if (index >= 0 && index !== selected) quickFeedback('move');
          select(index);
        }}
        onPointerCancel={close}
        onLostPointerCapture={e=>{
          if (gesture.current?.id === e.pointerId) close();
        }}
        onPointerUp={e=>{
          const press = gesture.current;
          if (!press || press.id !== e.pointerId) return;
          gesture.current = null;
          window.clearTimeout(timer.current);
          if (!open) return;
          const index = hit(e.clientX,e.clientY);
          if (index >= 0) { skipClick.current = true; choose(index); }
          else if (!press.held) { skipClick.current = true; close(); }
          else select(-1);
        }}
        onKeyDown={e=>{
          if (e.key === 'ArrowDown' || (e.shiftKey && e.key === 'Enter')) {
            e.preventDefault();
            if (open) menu.current?.querySelector('button')?.focus();
            else {
              focusMenu.current = true;
              setOpen(true);
            }
          }
        }}
        onClick={e=>{
          if (skipClick.current && e.detail) return;
          if (open) close();
          else choose(0);
        }}>+</button>}
    </div>
    <div ref={fit} className="account-big">{amount}</div>
    <small>{label}{account.isArchived && ' · Archived'}</small>
    {liability && !account.isArchived && <div><button className="account-pay" onClick={pay}>Pay off</button></div>}
    <div className="account-dim" aria-hidden="true" inert={!open} onClick={close}/>
    <div ref={menu} onKeyDown={groupKeys} id="account-actions" role="group" aria-label="Account actions" inert={!open}>
      {actions.map((a,i)=><button key={a.name} className={selected===i?'on':''} onClick={()=>choose(i)}>
        <span aria-hidden>{a.icon}</span>{a.name}
      </button>)}
    </div>
  </header>;
}
