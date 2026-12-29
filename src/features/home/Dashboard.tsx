import { GripVertical, ChevronUp, ChevronDown } from 'lucide-react';
import { useCardSort } from './useCardSort';
import { requestCamera } from '@/features/transactions/receiptStream';
import { cashForecast } from '@/domain/cashForecast';
import { useSafeToSpendInput } from '@/app/useSafeToSpend';
import { Fragment, useMemo, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useLedger, useFmt } from '@/app/ledger';
import { rememberView } from '@/app/sessionState';
import { useUI } from '@/app/ui';
import { Sheet, Card } from '@/components/ui';
import { budgetRows, budgetTotals } from '@/domain/budgets';
import { goalRows } from '@/domain/goals';
import { addDays, periodContaining } from '@/domain/dates';
import { isCounted } from '@/domain/journal';
import { entryActions } from '../transactions/entryActions';
import type { ActivityItem } from '../transactions/items';
import { TxList } from '../transactions/TxList';

const defaults = ['Spending overview','Safe to spend','Recent','Income and spending','Monthly budgets','Upcoming bills','Needs attention','Templates'];
import { Explore } from '../analytics/Explore';
import { useTools, updateTools } from '@/app/deviceTools';
const reports=['Custom report 1','Custom report 2'];
const extras = [...reports,'Payday','Quick actions','Spending calendar','Categories','Top merchants','Subscriptions','Cash flow'];
const key = 'pl-dashboard-v1';
export function readDashboard(): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Array.isArray(data) && data.every(x => typeof x === 'string')) return [...new Set<string>(data.map(id =>
      id === 'Check these' || id === 'Priorities' ? 'Needs attention' :
      id === 'Cash and spending' ? 'Income and spending' : id))];
  } catch { /* Local preferences may be unavailable. */ }
  return defaults;
}
function persist(ids: string[]) {
  try { localStorage.setItem(key, JSON.stringify(ids)); return true; }
  catch { return false; }
}

export function TemplateButton({ id }: {id:string}) {
  const [selected,setSelected] = useState(() => readDashboard().includes('tx:'+id));
  const {toast} = useUI();
  return <button type="button" aria-pressed={selected} onClick={() => {
    const next = readDashboard().filter(x => x !== 'tx:'+id);
    if (!selected) {
      if (!next.includes('Templates')) next.push('Templates');
      next.push('tx:'+id);
    }
    if (!persist(next)) return toast('Could not save Home preferences');
    window.dispatchEvent(new Event(key));
    setSelected(!selected);
    toast(selected ? 'Template removed' : 'Added to Home templates');
  }}>{selected ? 'Remove from templates' : 'Use as Home template'}<span aria-hidden>{selected?'−':'＋'}</span></button>;
}

export function Dashboard({cards,items,days,accounts}: {accounts:ReactNode;cards:Record<string,ReactNode>;items:ActivityItem[];days:number[]}) {
  const L = useLedger();
  const {openSheet, toast} = useUI();
  const fmt = useFmt();
  const [editing,setEditing] = useState(false);
  const [order,setOrder] = useState(readDashboard);
  useEffect(() => {
    const refresh = () => setOrder(readDashboard());
    window.addEventListener(key,refresh);
    return () => window.removeEventListener(key,refresh);
  },[]);
  const [compact,setCompact] = useState(() => readDashboard().includes('compact'));
  const actions = ['expense','income','transfer','accounts','recurring','backup','Scan receipt'] as const;
  const [announcement, announce] = useState('');
  const [focus,setFocus] = useState<{title:string; rows:ActivityItem[]}>();
  const [ranges,setRanges] = useState<Record<string,string>>({});
  const [sources,setSources] = useState<Record<string,string>>({});
  const money = (n:number) => fmt.money(n,L.base);
  const month = periodContaining('month', L.today, L.prefs);

  const local = items.filter(i => i.currency === L.base && isCounted(i.entry));

  const labels = new Map([...defaults,...extras].map(x => [x,x]));
  const nodes = new Map(Object.entries(cards));
  const {collapsed=[]}=useTools();
  for(const id of reports) nodes.set(id,<Explore slot={id} currency={L.base}/>);
  function pin(id:string,name:string,amount:number,limit:number,tab:'budgets'|'goals') {
    labels.set(id,(tab === 'budgets' ? 'Budget · ' : 'Goal · ')+name);
    nodes.set(id,<Link to="/budget" onClick={() => rememberView('budget.tab',tab)} className="card block space-y-2 p-4">
      <div className="flex flex-wrap justify-between gap-1"><strong>{name}</strong><span className="tnum">{money(amount)} / {money(limit)}</span></div>
      <progress className="w-full accent-current" max={limit} value={Math.max(0,amount)} aria-label={name}/>
      <p className="muted text-sm">{tab === 'goals' ? 'Saved' : 'Spent'} · {Math.round(100*amount/limit)}%</p>
    </Link>);
  }
  const budgets = L.plans.budgets.filter(b => b.currencyCode === L.base && (editing || order.includes('b:'+b.id) || (order.includes('Monthly budgets') && b.period === 'monthly' && !b.rules)));
  const progress = budgetRows(budgets,L.state,L.today,L.prefs).rows;
  const totals = budgetTotals(progress,L.base,L.today);
  const percent = totals && totals.amountMinor > 0 ? Math.max(0,Math.round(100 * totals.spentMinor / totals.amountMinor)) : null;
  nodes.set('Monthly budgets',<Link to="/budget" onClick={() => rememberView('budget.tab','budgets')} className="card block space-y-2">
    <span className="flex flex-wrap justify-between gap-2"><strong>Monthly budgets</strong><span className="text-sm font-semibold text-accent">View all</span></span>
    {totals ? <>
      {percent !== null && <span className="flex items-center gap-3">
        <span role="progressbar" aria-label="Monthly spending" aria-valuenow={Math.min(100,percent)} aria-valuetext={percent+'%'}
          className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-chip">
          <span className={'block h-full rounded-full '+(totals.remainingMinor < 0 ? 'bg-bad' : 'bg-accent')} style={{width:Math.min(100,percent)+'%'}} />
        </span>
        <strong className={totals.remainingMinor < 0 ? 'text-bad' : 'text-accent'}>{percent}%</strong>
      </span>}
      <span className="muted block text-sm">{money(totals.spentMinor)} / {money(totals.amountMinor)} · {money(Math.abs(totals.remainingMinor))} {totals.remainingMinor < 0 ? 'over budget' : 'left'}</span>
    </> : <span className="muted block text-sm">Set a monthly budget</span>}
  </Link>);
  for (const p of progress) {
    const b = p.budget;
    pin('b:'+b.id,b.rules?.name || (b.categoryId ? L.categoriesById.get(b.categoryId)?.name ?? 'Category' : 'All spending'),p.spentMinor,p.amountMinor,'budgets');
  }
  for (const p of goalRows(L.plans.goals,L.plans.contributions,L.today)) {
    if (!p.goal.isArchived && p.goal.currencyCode === L.base) pin('g:'+p.goal.id,p.goal.name,p.savedMinor,p.goal.targetMinor,'goals');
  }
  const templates = items.filter(i => i.currency === L.base && order.includes('tx:'+i.entry.id));
  if (templates.length) nodes.set('Templates',<Card title="Templates">{templates.map(i => <button key={i.key} className="flex min-h-11 w-full items-center justify-between" onClick={() => {
    const copy = entryActions(i.entry,L.state).copy;
    if (copy) openSheet(copy);
    else toast('This entry can no longer be copied');
  }}>{i.title} <strong>{money(i.amountMinor)}</strong></button>)}</Card>);
  nodes.set('Quick actions',<div className="grid grid-cols-3 gap-2">
    {!order.includes('skip:Scan receipt') && <button data-scan="true" className="btn col-span-3" onClick={() => openSheet({kind:'scan',camera:requestCamera()})}>Scan receipt</button>}
    {(['expense','income','transfer'] as const).filter(x => !order.includes('skip:'+x)).map(mode => <button className="btn capitalize" key={mode} onClick={() => openSheet({kind:'entry',init:{mode}})}>{mode}</button>)}
    {(['accounts','recurring','backup'] as const).filter(x => !order.includes('skip:'+x)).map(x =>
      <Link className="btn capitalize" key={x} to={'/'+x}>{x === 'recurring' ? 'Bills' : x}</Link>)}
  </div>);
  const daily = days.map((n,i) => n - (days[i-1] ?? 0));
  const peak = Math.max(1,...daily);
  nodes.set('Spending calendar',<Card title="Spending calendar">
    <p className="muted mb-2 text-sm">This month · darker days mean more spent. Tap a date for activity.</p>
    <div className="grid grid-cols-7 gap-1">{daily.map((n,i) => {
      const date = addDays(month.start,i);
      return <button key={date} className="relative min-h-11 rounded-xl" aria-label={date+' '+money(n)}
        onClick={() => setFocus({title:fmt.date(date,'short')+' · '+money(n),rows:local.filter(x => x.date === date)})}>
        <span className="absolute inset-0 rounded-xl bg-accent" style={{opacity:.04+.46*Math.max(0,n)/peak}}/>
        <span className="relative">{Number(date.slice(-2))}</span></button>;
    })}</div>
  </Card>);
  for (const label of ['Categories','Top merchants']) {
    if (!order.includes(label)) continue;
    const range=ranges[label]??'month';
    const start = range === 'month' ? month.start : addDays(L.today,1-Number(range));
    const spending = local.filter(i => i.date >= start && i.date <= L.today && i.kind === 'expense' && (!sources[label] || i.accountIds.includes(sources[label]!)));
    const groups = new Map<string,ActivityItem[]>();
    for (const i of spending) {
      const name = label === 'Categories' ? (i.categoryIds.length > 1 ? 'Split purchases' : L.categoriesById.get(i.categoryIds[0] ?? '')?.name ?? 'Other') : i.entry.merchant || 'No merchant';
      if (!groups.has(name)) groups.set(name,[]);
      groups.get(name)!.push(i);
    }
    const ranked = [...groups].map(([name,rows]) => ({name,rows,total:rows.reduce((n,i) => n+i.amountMinor,0)})).sort((a,b) => b.total-a.total);
    const totalSpent = ranked.reduce((n,x) => n+x.total,0);
    const colors = ['var(--focus)','#148575','#d38224','#c34d79','#6384ad'];
    let end = 0;
    const slices: string[] = [];
    for (const [i,x] of ranked.slice(0,5).entries()) {
      const from = end;
      end += 100*x.total/totalSpent;
      slices.push(colors[i]+' '+from+'% '+end+'%');
    }
    nodes.set(label,<Card title={label}>
      <select className="input" aria-label={label+' time range'} value={range} onChange={e => setRanges({...ranges,[label]:e.target.value})}>
        <option value="month">This month</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
      </select>
      <select className="input mt-2" aria-label={label+' account'} value={sources[label]??''} onChange={e=>setSources({...sources,[label]:e.target.value})}>
        <option value="">All accounts</option>
        {L.state.accounts.filter(a=>a.currencyCode===L.base).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      <p className="muted py-2 text-sm">Top purchases before refunds</p>
      {label === 'Categories' && totalSpent > 0 &&
        <div aria-hidden className="mx-auto my-3 grid size-36 place-items-center rounded-full" style={{background:'conic-gradient('+slices.join(',')+',var(--line) '+end+'% 100%)'}}>
          <div className="grid size-28 place-items-center rounded-full bg-card text-sm font-semibold">{money(totalSpent)}</div>
        </div>}
      {!ranked.length && <p>No purchases in this period</p>}
      {ranked.slice(0,5).map(({name,rows,total},i) => <button key={name} className="block min-h-11 w-full py-2 text-left" onClick={() => setFocus({title:name,rows})}>
        <span className="flex justify-between gap-2"><span className="truncate">{name}</span>{money(total)}</span>
        <span className="mt-1 block h-1.5 rounded-full bg-accent" style={{backgroundColor:label === 'Categories' ? colors[i] : undefined,width:100*total/Math.max(1,ranked[0]!.total)+'%'}}/>
      </button>)}
    </Card>);
  }
  nodes.set('Subscriptions',<Link to="/recurring" className="card block p-4 font-semibold">Manage subscriptions and bills →</Link>);
  nodes.set('Cash flow',<FlowCalendar/>);
  const visible = order.filter(id => labels.has(id));
  const startDrag = useCardSort(editing, move);
  function move(from:number, position:number) {
    const id = visible[from]!;
    const to = order.indexOf(visible[position]!);
    announce(labels.get(id) + ', position ' + (position+1) + ' of ' + visible.length);
    const next = order.filter(x => x !== id);
    next.splice(to,0,id);
    setOrder(next);
  }
  function save() {
    const ids = order.filter(x => x !== 'compact');
    if (compact) ids.push('compact');
    if (!persist(ids)) toast('Layout saved for this session only');
    setEditing(false);
  }
  return <>
    <div className={'flex flex-col '+(compact ? 'gap-3' : 'gap-[var(--section-gap)]')}>
      {visible.length === 0 && accounts}
      {visible.map((id,index) => <Fragment key={id}>{collapsed.includes(id)?<details className="space-y-3"><summary className="cursor-pointer font-semibold">{labels.get(id)}</summary>{nodes.get(id)}</details>:nodes.get(id)}{index === (visible[0] === 'Spending overview' && visible[1] === 'Safe to spend' ? 1 : 0) && accounts}</Fragment>)}
    </div>
    <button className="btn w-full" onClick={() => setEditing(true)}>Customize Home</button>
    {editing && <Sheet open title="Customize Home" onClose={save} footer={<button className="btn btn-primary w-full" onClick={save}>Done</button>}>
      <p className="muted text-sm">Select cards to show on Home. Drag a handle or use the arrows to reorder.</p>
      <span className="sr-only" role="status">{announcement}</span>
      {[...visible,...[...labels.keys()].filter(id => !order.includes(id))].map((id,i) => {
        const shown = order.includes(id);
        return <div key={id} data-sort-row={shown ? id : undefined}
          className="home-sort-row flex min-h-14 items-center border-b border-line">
          {shown && <span data-reorder-handle aria-hidden="true" className="grid size-11 shrink-0 cursor-grab touch-none place-items-center text-ink2"
            onPointerDown={startDrag} onContextMenu={e=>e.preventDefault()}><GripVertical size={19}/></span>}
          <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-2 text-sm font-medium [overflow-wrap:anywhere]"><input type="checkbox" checked={shown} onChange={() => setOrder(shown ? order.filter(x => x !== id) : [...order,id])}/>{labels.get(id)}</label>
          {shown && <button type="button" className="min-h-11 min-w-11 text-xs text-accent" aria-label={'Start collapsed '+labels.get(id)} aria-pressed={collapsed.includes(id)} onClick={()=>updateTools({collapsed:collapsed.includes(id)?collapsed.filter(x=>x!==id):[...collapsed,id]})}>{collapsed.includes(id)?'Expand':'Fold'}</button>}
          {shown && [-1,1].map(delta => <button key={delta} className="grid size-11 shrink-0 place-items-center disabled:opacity-25" aria-label={(delta < 0 ? 'Move up ' : 'Move down ')+labels.get(id)} disabled={!visible[i+delta]} onClick={() => move(i,i+delta)}>{delta < 0 ? <ChevronUp size={18}/> : <ChevronDown size={18}/>}</button>)}
        </div>;
      })}
      {visible.includes('Quick actions') && <fieldset className="mt-4 grid grid-cols-2">
        <legend className="font-semibold">Choose quick actions</legend>
        {actions.map(x => {
          const skip = 'skip:'+x;
          const checked = !order.includes(skip);
          return <label key={x} className="flex min-h-11 items-center gap-2 capitalize"><input type="checkbox" checked={checked}
            onChange={() => setOrder(checked ? [...order,skip] : order.filter(v => v !== skip))}/>{x === 'recurring' ? 'Bills' : x}</label>;
        })}
      </fieldset>}
      <label className="flex min-h-12 items-center gap-3"><input type="checkbox" checked={compact} onChange={() => setCompact(!compact)}/>Compact spacing</label>
      <button className="btn" onClick={() => {updateTools({collapsed:[]});setOrder([...defaults,...order.filter(x => x.startsWith('tx:'))]);setCompact(false);}}>Reset layout</button>
    </Sheet>}
    {focus && <Sheet open title={focus.title} onClose={() => setFocus(undefined)}>{focus.rows.length ? <TxList items={focus.rows}/> : 'No activity'}</Sheet>}
  </>;
}

function FlowCalendar() {
  const input = useSafeToSpendInput();
  const forecast = useMemo(() => cashForecast(input),[input]);
  const fmt = useFmt();
  const [date,setDate] = useState('');
  const day = date || forecast.lowest.date;
  const money = (amount:number) => fmt.money(amount,forecast.currency);
  return <Card title="Cash flow">
    <p className="muted text-sm">Estimated low of {money(forecast.lowest.balanceMinor)} on {fmt.date(forecast.lowest.date,'short')}</p>
    <div className="my-3 flex gap-2 overflow-x-auto">{forecast.points.map(p =>
      <button key={p.date} className={'min-h-12 shrink-0 rounded-xl border px-3 '+(day === p.date ? 'border-accent text-accent' : 'border-line')}
        aria-pressed={day === p.date} onClick={() => setDate(p.date)}>
        {fmt.date(p.date,'short')}<strong className="block">{money(p.balanceMinor)}</strong>
      </button>)}</div>
    {forecast.events.filter(e => e.date === day).map((e,i) => <p key={i} className="flex justify-between gap-2 text-sm">
      {e.label}{e.optional && ' (optional)'}<span>{e.amountMinor === null ? 'Unknown' : money(e.amountMinor)}</span>
    </p>)}
    <Link to="/budget" onClick={() => rememberView('budget.tab','plan')} className="inline-flex min-h-11 items-center font-semibold text-accent">Full forecast →</Link>
  </Card>;
}
