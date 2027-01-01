import { useTools } from '@/app/deviceTools';
import { Actions, RowActions } from '../activity/Actions';
import { ChevronDown, Check, Copy, Info, Pencil, Trash2, Undo2 } from 'lucide-react';
import { useContextMenu } from '@/components/ContextMenu';
import { entryActions } from './entryActions';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { useDeleteEntry } from './useDeleteEntry';
import { useContext, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useFmt, useLedger, type Ledger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Sheet, TxIcon, kindLabel } from '@/components/ui';
import { categoryIcon } from './EntryPickers';
import { addDays, displayClockTime } from '@/domain/dates';
import { dayNet, type ActivityItem } from './items';

/** Money in is green with a plus, spending is ink with a minus, and moves between your own accounts are gray. */
function amountClass(item: ActivityItem) {
  if (item.pending) return 'text-ink2';
  if (item.kind === 'transfer' || item.kind === 'payment' || item.kind === 'adjustment') return 'text-ink2';
  return item.sign === '+' ? 'text-good' : '';
}

/** The icon and colour of an entry with one category, as its row shows it. */
export function categoryLook(L: Pick<Ledger, 'categoriesById' | 'toneOf'>, item: Pick<ActivityItem, 'categoryIds'>) {
  const cat = item.categoryIds.length === 1 ? L.categoriesById.get(item.categoryIds[0] as string) : undefined;
  return cat ? { icon: categoryIcon(cat.iconKey), tone: L.toneOf(cat.id) } : undefined;
}

function TxRow({ item, hideTime, accountRow }: { accountRow?: boolean; item: ActivityItem; hideTime?: boolean }) {
  const fmt = useFmt();
  const { openSheet, toast } = useUI();
  const L = useLedger();
  const together = L.settings.tracking?.mode === 'together';
  const controls=useContext(RowActions);
  const party=(item.entry.merchant||item.entry.payer)?.trim();
  const tools=useTools();
  const badge=party && tools.merchantBadges?.[party.toLowerCase()];
  const id = item.entry.id;
  const [expanded,toggle]=useState(false);
  const [options,show]=useState(false);
  const copy=options?entryActions(item.entry,L.state).copy:null;
  const remove = useDeleteEntry();
  const { trigger, menu } = useContextMenu(() => {
    const entry = L.state.entries.find((e) => e.id === id);
    if (!entry) return [];
    const q = entryActions(entry, L.state);
    return [
      [
        controls && {label:'Select transactions',icon:<Check/>,onSelect:()=>controls.select(item.key)},
        { label: 'View details', icon: <Info />, onSelect: () => openSheet({ kind: 'tx', id }) },
        { label: 'Edit', icon: <Pencil />, onSelect: () => openSheet({ kind: 'entry', editId: id }) },
        q.copy && { label: 'Copy', icon: <Copy />, onSelect: () => q.copy && openSheet(q.copy) },
        q.refund && { label: 'Record refund', icon: <Undo2 />, onSelect: () => q.refund && openSheet(q.refund) },
        q.canClear && { label: 'Mark as cleared', icon: <Check />, onSelect: () => void repo.markCleared(getDb(), [id]).then(() => toast('Marked as cleared'), () => toast('Couldn’t update that entry.', { tone: 'error' })) },
      ],
      [{ label: 'Delete', icon: <Trash2 />, destructive: true, onSelect: () => void remove(entry) }],
    ];
  }, { onTouchHold:controls?()=>controls.select(item.key):undefined, label: `${item.title} options`, onPreview: () => openSheet({ kind: 'tx', id }) });

  return (
    <>
    {menu}
    {options&&<Sheet open title={item.title+' · '+item.sign+fmt.money(item.amountMinor,item.currency)} onClose={()=>show(false)}>
      <div className="flex flex-col text-left">
        <button className="p-3 text-left" onClick={()=>{show(false);openSheet({kind:'tx',id})}}>View details</button>
        <button className="p-3 text-left" onClick={()=>{show(false);openSheet({kind:'entry',editId:id})}}>Edit</button>
        {copy&&<button className="p-3 text-left" onClick={()=>{show(false);openSheet(copy)}}>Copy</button>}
        <button className="p-3 text-left text-bad" onClick={()=>{show(false);void remove(item.entry)}}>Delete</button>
      </div>
    </Sheet>}
    <button type="button" {...(controls?.selected?{role:'checkbox','aria-checked':controls.selected.has(item.key)}:{'aria-haspopup':'dialog' as const,...trigger})}
      onClick={() => controls?.selected?controls.select(item.key):controls?show(true):openSheet({ kind: 'tx', id })}
      className="select-none [-webkit-touch-callout:none] flex min-h-[74px] w-full items-center gap-2.5 px-[var(--card-pad)] py-2.5 text-left active:bg-chip lg:hover:bg-chip [&+&]:before:absolute [&+&]:before:inset-x-[var(--card-pad)] [&+&]:before:top-0 [&+&]:before:border-t [&+&]:before:border-line relative">
      {controls?.selected&&<i aria-hidden className="activity-tick"/>}
      {accountRow ? null : party && !item.pending ? <span aria-hidden className="merchant-stamp" style={{color:'hsl('+[...party.toLowerCase()].reduce((v,c)=>(31*v+c.charCodeAt(0))%360,0)+' 58% '+(document.documentElement.dataset.theme==='dark'?'76%':'34%')+')'}}>
        {(typeof badge==="string" && badge) || party.split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase()}
      </span> : <TxIcon kind={item.kind} pending={item.pending} category={categoryLook(L, item)} />}
      <span className="tx-copy flex min-w-0 flex-1 flex-col">
        <span className={`line-clamp-2 [overflow-wrap:anywhere] [font:var(--type-row)] ${item.pending ? 'text-ink2' : ''}`}>{item.title}</span>
        <span className="muted line-clamp-2 [overflow-wrap:anywhere] text-[13px]">
          {controls && item.entry.reviewed && <span className="text-good">✓ Reviewed · </span>}
          {item.pending && <span className="mr-1 rounded-md bg-chip px-1.5 py-px text-[13px] font-semibold text-ink2">Pending</span>}
          {!item.pending && item.date > L.today && <span className="mr-1 rounded-md bg-chip px-1.5 py-px text-[13px] font-semibold text-ink2">Upcoming</span>}
          {item.kind === 'refund' && <span className="font-semibold text-good">Refund · </span>}
          {!hideTime && item.entry.transactionTime && <time dateTime={item.date+'T'+item.entry.transactionTime}>{displayClockTime(item.entry.transactionTime,L.settings.locale)} · </time>}
          {accountRow ? fmt.date(item.date, 'short') : item.subtitle || kindLabel(item.kind)}
        </span>
      </span>
      <span className={`tx-value tnum max-w-[62%] text-right [overflow-wrap:anywhere] [font:var(--type-row)] ${amountClass(item)}`}>
        <span className="sr-only">{kindLabel(item.kind)}: </span>{together && <span className="muted block text-right text-xs">{item.currency}</span>}{item.sign}{fmt.money(item.amountMinor, item.currency)}
      </span>
    </button>
    {!!item.lines?.length && !controls?.selected && <div className="tx-items">
      <button type="button" aria-expanded={expanded} aria-label={item.title+' · '+item.lines.length+(item.lines.length===1?' item':' items')}
        onClick={()=>toggle(!expanded)}>{item.lines.length} {item.lines.length===1?'item':'items'}<ChevronDown size={16}/></button>
      <div className="tx-lines" aria-hidden={!expanded}><div>
        {item.lines.map((line,i)=><div key={i} className="flex items-center justify-between gap-3 border-t border-line py-2">
          <span className="min-w-0 break-words font-semibold">{line.name}
            <small className="block font-normal text-ink2">{[L.categoriesById.get(line.categoryId)?.name,line.tags,line.note].filter(Boolean).join(' · ')}</small>
          </span><span className="tnum max-w-[52%] break-words">{fmt.money(line.amount,item.currency)}</span>
        </div>)}
      </div></div>
    </div>}
    </>
  );
}

/** Rows drawn at first, and added each time the end of the list comes near. */
const PAGE = 60;
/** How many rows each list had drawn, kept while the app is open, so coming back restores the same depth. */
const drawn = new Map<string, number>();

/** Draw `items` a page at a time: thousands of rows at once froze the screen for seconds. */
function usePaged(total: number, key: string | undefined) {
  const [count, setCount] = useState(() => Math.max(PAGE, (key && drawn.get(key)) || 0));
  const end = useRef<HTMLDivElement>(null);
  const more = count < total;
  useEffect(() => { if (key) drawn.set(key, count); }, [key, count]);
  useEffect(() => {
    const el = end.current;
    if (!more || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setCount((c) => c + PAGE); }, { rootMargin: '1200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [more, count]);
  return { count, more, end, showMore: () => setCount(c => Math.min(total, c + PAGE)) };
}

/** Rows grouped under date headings, each day in its own card with the day's net beside the date. */
export function TxList({ accountRows, items, limit, dated = true, swipe = false, pageKey, hideDailyNet, hideTime }: { accountRows?: boolean; hideTime?: boolean; hideDailyNet?: boolean; swipe?: boolean; items: ActivityItem[]; limit?: number; dated?: boolean; pageKey?: string }) {
  const fmt = useFmt();
  const { today } = useLedger();
  const { count, more, end, showMore } = usePaged(items.length, pageKey);
  const moreLabel = items.length - count <= PAGE ? `Show all ${items.length} entries` : `Show next ${PAGE} entries`;
  const shown = items.slice(0, limit ?? count);
  if (accountRows) return <>
    {shown.map(item => <section className="account-row" key={item.key}><TxRow item={item} accountRow hideTime /></section>)}
    {more && <div ref={end}><button className="btn" onClick={showMore}>{moreLabel}</button></div>}
  </>;
  if (!dated) return <div className="overflow-hidden rounded-[var(--radius-card)] bg-card">{shown.map((it) => <TxRow key={it.key} item={it} hideTime={hideTime} />)}</div>;
  const groups: [string, ActivityItem[]][] = [];
  for (const it of shown) {
    const last = groups[groups.length - 1];
    if (last && last[0] === it.date) last[1].push(it);
    else groups.push([it.date, [it]]);
  }
  const yesterday = addDays(today, -1);
  return (
    <div className="flex flex-col gap-1">
      {groups.map(([date, list]) => {
        const net = hideDailyNet ? null : dayNet(list, today);
        const relative = date === today ? 'Today' : date === yesterday ? 'Yesterday' : null;
        return (
          <section key={date}>
            <h3 className="flex items-baseline justify-between gap-3 px-1 pb-2 pt-4 text-[15px]">
              <span>{relative ? <><strong className="font-semibold">{relative}</strong><span className="muted"> · {fmt.date(date, 'weekday')}</span></> : <strong className="font-semibold">{fmt.date(date, 'weekday')}</strong>}</span>
              {net && <span className={`tnum whitespace-nowrap ${net.amountMinor > 0 ? 'font-semibold text-good' : 'muted'}`}>{fmt.money(net.amountMinor, net.currency, { signDisplay: 'exceptZero' })}</span>}
            </h3>
            <div className="overflow-hidden rounded-[var(--radius-card)] bg-card">{list.map(it => swipe ? <EditableRow key={it.key} item={it} hideTime={hideTime} /> : <TxRow key={it.key} item={it} hideTime={hideTime} />)}</div>
          </section>
        );
      })}
      {!limit && more && (
        <div ref={end} className="flex justify-center py-4">
          <button type="button" className="btn btn-ghost text-accent" onClick={showMore}>{moreLabel}</button>
        </div>
      )}
    </div>
  );
}

const REVEAL = 144;

/** Horizontal movement reveals buttons only. Vertical panning stays with the browser. */
function EditableRow({item,hideTime}:{item:ActivityItem;hideTime?:boolean}) {
  const controls=useContext(RowActions);
  if (!controls) return <SwipeRow item={item} hideTime={hideTime}/>;
  const active=controls.expanded===item.key;
  const party=item.entry.merchant||item.entry.payer;
  return <div className="editable-row">
    <SwipeRow item={item} hideTime={hideTime}/>
    {active && <div className="row-tools">
      <Actions rows={[item]} done={()=>controls.expand('')}/>
      <div className="flex flex-wrap gap-3 text-sm text-accent">
        <button className="min-h-11" onClick={()=>controls.select(item.key)}>Select multiple</button>
        {party && <button className="min-h-11 break-words" onClick={()=>controls.similar(item)}>All visits · {party}</button>}
      </div>
    </div>}
  </div>;
}

function SwipeRow({ item, hideTime }: { item: ActivityItem; hideTime?: boolean }) {
  const controls=useContext(RowActions);
  const active=controls?.expanded===item.key;
  const { openSheet } = useUI();
  const remove = useDeleteEntry();
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ x: number; y: number; id: number; dragging: boolean } | null>(null);
  const suppressTap = useRef(false);

  useEffect(() => {
    if (!open) return;
    function dismiss(e: Event) {
      if (!row.current?.contains(e.target as Node)) setOpen(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        row.current?.querySelector('button')?.focus();
      }
    }
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('scroll', dismiss, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('scroll', dismiss, true);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  function finish() {
    gesture.current = null;
    setDragging(false);
    row.current?.style.removeProperty('--drag');
  }

  return (
    <div ref={row} className="activity-row" style={{ '--reveal': REVEAL + 'px' } as CSSProperties} data-open={open} data-dragging={dragging}
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        suppressTap.current = false;
        if (e.clientX < 22 || e.clientX > window.innerWidth - 22) return;
        gesture.current = { x: e.clientX, y: e.clientY, id: e.pointerId, dragging: false };
        const button = (e.target as Element).closest('button');
        button?.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={e => {
        const g = gesture.current;
        if (!g || g.id !== e.pointerId) return;
        const dx = e.clientX - g.x;
        const dy = e.clientY - g.y;
        if (!g.dragging) {
          if (Math.hypot(dx, dy) <= 10) return;
          suppressTap.current = true;
          if (Math.abs(dx) < Math.abs(dy) * 1.4) return finish();
          g.dragging = true;
          setDragging(true);
        }
        const offset = Math.max(-REVEAL, Math.min(0, dx - (open ? REVEAL : 0)));
        e.currentTarget.style.setProperty('--drag', offset + 'px');
      }}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onPointerUp={e => {
        const g = gesture.current;
        if (g?.id !== e.pointerId) return;
        if (g.dragging) setOpen(open ? e.clientX - g.x < 36 : g.x - e.clientX >= 44);
        finish();
      }}
      onClickCapture={e => {
        if ((e.target as Element).closest('.activity-actions')) return;
        if (suppressTap.current && e.detail) e.stopPropagation();
        else if (open) { e.stopPropagation(); setOpen(false); }
      }}>
      <TxRow item={item} hideTime={hideTime} />
      {controls && <div className="toggle-slot"><button className="row-toggle" aria-expanded={active} aria-label={'Quick edit '+item.title}
      onClick={()=>controls.expand(active?'':item.key)}>{active?'−':'•••'}</button></div>}
      {(open || dragging) && <div className="activity-actions" inert={!open}
        onPointerDown={e => e.stopPropagation()}>
        <button type="button" className="bg-btn text-btn-ink" onClick={() => {
          setOpen(false);
          openSheet({ kind: 'entry', editId: item.entry.id });
        }}><Pencil aria-hidden />Edit</button>
        <button type="button" className="bg-bad-t text-bad" onClick={() => {
          setOpen(false);
          void remove(item.entry);
        }}><Trash2 aria-hidden />Delete</button>
      </div>}
    </div>
  );
}
