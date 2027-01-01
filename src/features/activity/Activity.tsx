import {parseTags} from '@/domain/tags';
import { AppliedFilters } from '@/components/AppliedFilters';
import './activity.css';
import { ActivityHeader } from './ActivityHeader';
import { RowActions } from './Actions';
import { useTools, updateTools } from '@/app/deviceTools';
import { useUI } from '@/app/ui';
import { Selection } from './Selection';
import { AmountInput } from '@/components/AmountInput';
import { DateCalendar } from './ActivityTools';
import { CurrencySwitch } from '@/components/CurrencyTracking';
import { useSessionState } from '@/app/sessionState';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { Check, Search, SlidersHorizontal, SearchX } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, EmptyState, Sheet } from '@/components/ui';
import { addDays, addMonths, periodContaining } from '@/domain/dates';
import { addMinor, parseMoneyInput } from '@/domain/money';
import { TxList } from '@/features/transactions/TxList';
import { activityItems, buildItems, type ActivityItem } from '@/features/transactions/items';

/** A wrapping group of single-choice chips with a heading. */
function ChipGroup<T extends string>({ title, value, options, onChange, children }: {
  title: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; children?: ReactNode;
}) {
  return (
    <fieldset className="mb-5 min-w-0">
      <legend className="mb-2.5 text-[17px] font-bold">{title}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={o.value} type="button" className="chip" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
            {value === o.value && <Check className="size-4" aria-hidden />}{o.label}
          </button>
        ))}
      </div>
      {children}
    </fieldset>
  );
}

type TypeFilter = 'all' | 'income' | 'spending' | 'transfers' | 'refunds' | 'pending';

const TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'spending', label: 'Spending' }, { value: 'income', label: 'Income' },
  { value: 'pending', label: 'Pending' }, { value: 'transfers', label: 'Transfers & payments' }, { value: 'refunds', label: 'Refunds' },
];

type When = 'any' | 'this' | 'last' | 'three' | 'custom';
const WHEN_OPTIONS: { value: When; label: string }[] = [
  { value: 'any', label: 'Any time' }, { value: 'this', label: 'This month' }, { value: 'last', label: 'Last month' },
  { value: 'three', label: '3 months' }, { value: 'custom', label: 'Custom' },
];

function matchesType(i: ActivityItem, t: TypeFilter): boolean {
  switch (t) {
    case 'income': return i.kind === 'income';
    case 'spending': return i.kind === 'expense';
    case 'transfers': return i.kind === 'transfer' || i.kind === 'payment';
    case 'refunds': return i.kind === 'refund';
    case 'pending': return i.pending;
    default: return true;
  }
}

export function Activity() {
  const L = useLedger();
  const [q, setQ] = useSessionState<string>('activity.q', '');
  const [type, setType] = useSessionState<TypeFilter>('activity.type', 'all', TYPE_OPTIONS.map(o => o.value));
  const fmt = useFmt();
  const refunds=useMemo(()=>{
    const links=new Map(L.state.entries.filter(e=>e.refundOfId && !e.deletedAt && e.status==='posted' && e.date<=L.today).map(e=>[e.id,e.refundOfId!]));
    const totals=new Map<string,number>();
    for(const p of L.state.postings){
      const purchase=links.get(p.entryId);
      if(purchase && p.ledgerKind==='account') totals.set(purchase,addMinor(totals.get(purchase)??0,Math.abs(p.amountMinor)));
    }
    return totals;
  },[L.state.entries,L.state.postings,L.today]);
  const [selecting,setSelecting]=useState<string|null>(null);
  const [expanded,expand]=useState('');
  const [viewName,nameView]=useState('');
  const {activityViews=[]}=useTools();
  const {toast}=useUI();
  const [frequency,setFrequency]=useSessionState<string>('activity.frequency','');
  const [review,setReview]=useSessionState<string>('activity.review','');
  const [weekdays,setDays]=useSessionState<string>('activity.weekdays','');
  const [merchant,setMerchant]=useSessionState<string>('activity.merchant','');
  const [extra,setExtra]=useSessionState<string>('activity.extraCategories','');
  const [showFilters, setShowFilters] = useState(false);
  const [periodOnly,choosePeriod]=useState(false);
  const [customDates, setCustomDates] = useState(false);
  const [savedAccountId, setAccountId] = useSessionState<string>('activity.accountId', '');
  const [savedCurrency, setCurrency] = useSessionState<string>('activity.currency', '');
  const currency = L.settings.tracking?.mode === 'separate' ? '' : savedCurrency;
  const [savedTag, setTag] = useSessionState<string>('activity.tag', '');
  const [savedCategoryId, setCategoryId] = useSessionState<string>('activity.categoryId', '');
  const month = periodContaining('month', L.today, L.prefs);
  const [day,pickDay]=useState('');
  const [from, setFrom] = useSessionState<string>('activity.from', month.start);
  const [to, setTo] = useSessionState<string>('activity.to', month.end);
  const [min, setMin] = useSessionState<string>('activity.min', '');
  const [max, setMax] = useSessionState<string>('activity.max', '');
  const separate = L.settings.tracking?.mode === 'separate';
  const accountId = L.accountsById.has(savedAccountId) && (!separate || L.accountsById.get(savedAccountId)?.currencyCode === L.base) ? savedAccountId : '';
  const categoryId = L.categoriesById.has(savedCategoryId) ? savedCategoryId : '';
  const ids=useMemo(()=>{
    let rest:unknown;
    try {rest=JSON.parse(extra||'[]');} catch {rest=[];}
    return [categoryId,...(Array.isArray(rest)?rest:[])].filter((id):id is string=>!!id&&L.categoriesById.has(id));
  },[extra,categoryId,L.categoriesById]);
  function categories(next:string[]) {
    setCategoryId(next[0]??'');
    setExtra(JSON.stringify(next.slice(1)));
  }
  const all = useMemo(() => (accountId ? buildItems(L, { accountId }) : activityItems(L)).filter(i => !separate || i.currency === L.base), [L, accountId, separate]);
  const tagOptions = useMemo(() => [...new Set(all.flatMap(i =>
    [...(i.entry.tags??[]),...(i.lines??[]).flatMap(l=>parseTags(l.tags))].map(t => t.toLowerCase())))].sort(), [all]);
  const tag = tagOptions.includes(savedTag) ? savedTag : '';
  const calendarItems = useMemo(() => accountId ? activityItems(L).filter(i => !separate || i.currency === L.base) : all,
    [L, accountId, all, separate]);
  const parse = (s: string, cur: string) => {
    const r = parseMoneyInput(s, cur, L.settings.locale);
    return r.ok ? r.minor : null;
  };
  // Typing stays instant; the list catches up a moment later.
  const query = useDeferredValue(q);
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return all.filter((i) => {
      if (currency && i.currency !== currency) return false;
      if (!matchesType(i, type)) return false;
      if (needle && !i.search.includes(needle)) return false;
      if (tag && !i.entry.tags?.some(t => t.toLowerCase() === tag) &&
        !i.lines?.some(l=>(!ids.length || ids.includes(l.categoryId) || ids.includes(L.categoriesById.get(l.categoryId)?.parentCategoryId??'')) &&
        parseTags(l.tags).some(t=>t.toLowerCase()===tag))) return false;
      if (ids.length && !i.categoryIds.some(id=>ids.includes(id)||ids.includes(L.categoriesById.get(id)?.parentCategoryId??''))) return false;
      if (frequency && i.recurring !== (frequency==='recurring')) return false;
      if (review && !!i.entry.reviewed !== (review==='reviewed')) return false;
      if (weekdays && !weekdays.includes(String(new Date(i.date+'T12:00Z').getUTCDay()))) return false;
      if (merchant && (i.entry.merchant||i.entry.payer||'').trim().toLowerCase()!==merchant.trim().toLowerCase()) return false;
      if (from && i.date < from) return false;
      if (to && i.date > to) return false;
      const lo = min ? parse(min, i.currency) : null;
      const hi = max ? parse(max, i.currency) : null;
      if (lo !== null && i.amountMinor < lo) return false;
      if (hi !== null && i.amountMinor > hi) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, query, type, currency, tag, ids, frequency, review, weekdays, merchant, from, to, min, max,L.categoriesById]);
  const period=periodContaining('month',from||L.today,L.prefs);
  const monthly=from===period.start && to===period.end;
  const items=day?matches.filter(i=>i.date===day):matches;
  const quick=TYPE_OPTIONS.filter(o=>o.value!=='pending'&&o.value!=='refunds');
  const activeFilters = [type==='pending'||type==='refunds',frequency,review,weekdays,merchant,currency, accountId, tag, ...ids, !monthly&&(from || to), min, max].filter(Boolean).length;
  const presets: Record<Exclude<When, 'any' | 'custom'>, [string, string]> = {
    this: [month.start, month.end],
    last: [periodContaining('month', addDays(month.start, -1), L.prefs).start, addDays(month.start, -1)],
    three: [addMonths(month.start, -2), month.end],
  };
  const preset = (Object.keys(presets) as (keyof typeof presets)[]).find((k) => presets[k][0] === from && presets[k][1] === to);
  const when: When = customDates ? 'custom' : !from && !to ? 'any' : preset ?? 'custom';
  const pickWhen = (w: When) => {
    pickDay('');setCustomDates(w === 'custom');
    if (w === 'any') { setFrom(''); setTo(''); }
    else if (w !== 'custom') { setFrom(presets[w][0]); setTo(presets[w][1]); }
  };
  const clear = () => { pickDay(''); setType('all'); setCurrency(''); setAccountId(''); categories([]); setFrequency('');setReview('');setDays('');setMerchant(''); setTag(''); setFrom(''); setTo(''); setMin(''); setMax(''); setCustomDates(false); };

  const snapshot={q,type,accountId,currency,tag,categoryId,extra,frequency,review,weekdays,merchant,from,to,min,max};
  function storeViews(views:typeof activityViews){
    try {updateTools({activityViews:views});nameView('');}
    catch {toast('Could not save device filters.',{tone:'error'});}
  }
  function applyView(v:Record<string,string>){
    pickDay('');setQ(v.q??'');setType((v.type||'all') as TypeFilter);setCurrency(v.currency??'');
    setAccountId(v.accountId??'');setCategoryId(v.categoryId??'');setExtra(v.extra??'');
    setFrequency(v.frequency??'');setReview(v.review??'');setDays(v.weekdays??'');
    setMerchant(v.merchant??'');setTag(v.tag??'');setFrom(v.from??'');setTo(v.to??'');
    setMin(v.min??'');setMax(v.max??'');setCustomDates(false);
  }
  const [beforeEdit, rememberFilters] = useState(snapshot);
  const dateError = from && to && from > to ? 'Choose an end date on or after the start date.' : '';
  const unit = currency || L.base;
  const lower = min ? parse(min, unit) : null;
  const upper = max ? parse(max, unit) : null;
  const amountError = min && lower === null ? 'Enter a valid minimum amount.'
    : max && upper === null ? 'Enter a valid maximum amount.'
    : lower !== null && upper !== null && lower > upper ? 'Maximum must be at least the minimum.' : '';
  const filterError = dateError || amountError;
  function dismissFilters() {
    if (periodOnly ? dateError : filterError) {
      applyView(beforeEdit);
      toast('Invalid filters discarded. Previous filters restored.');
    }
    choosePeriod(false);
    setShowFilters(false);
  }
  const dateControls=(
          <ChipGroup title="When" value={when} options={WHEN_OPTIONS} onChange={pickWhen}>
            {when === 'custom' && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <label className="flex min-w-0 flex-col"><span className="label">From date</span><input type="date" className="input" value={from} onChange={(e) => {pickDay('');setFrom(e.target.value)}} /></label>
                <label className="flex min-w-0 flex-col"><span className="label">To date</span><input type="date" className="input" value={to} onChange={(e) => {pickDay('');setTo(e.target.value)}} /></label>
              </div>
            )}
            <DateCalendar anchor={from} items={calendarItems} select={date=>{pickDay('');setFrom(date);setTo(date);setCustomDates(false);}}/>
          </ChipGroup>);
  const dayNames=Array.from({length:7},(_,i)=>fmt.date(addDays('2026-01-04',i),'weekdayName'));
  const chips:[string,string,()=>void][]=[
    ['type',quick.some(o=>o.value===type)?'':TYPE_OPTIONS.find(o=>o.value===type)!.label,()=>setType('all')],
    ['merchant',merchant,()=>setMerchant('')],
    ['review',review,()=>setReview('')],
    ['frequency',frequency,()=>setFrequency('')],
    ['days',dayNames.filter((_,i)=>weekdays.includes(String(i))).map(d=>d.slice(0,3)).join(' '),()=>setDays('')],
    ['when',monthly?'':from && from===to?fmt.date(from,'long'):from||to?(from?fmt.date(from):'Start')+' – '+(to?fmt.date(to):'Today and later'):'',()=>{setFrom('');setTo('');setCustomDates(false);}],
    ['account',L.accountsById.get(accountId)?.name??'',()=>setAccountId('')],
    ['currency',currency,()=>setCurrency('')],
    ['tag',tag?'#'+tag:'',()=>setTag('')],
    ['min',min?'Min '+min:'',()=>setMin('')],
    ['max',max?'Max '+max:'',()=>setMax('')],
  ];
  for(const id of ids) chips.push(['category'+id,L.categoriesById.get(id)!.name,()=>categories(ids.filter(c=>c!==id))]);
  return (
    <div className="activity-page">
      {selecting!==null ? <Selection refunds={refunds} initial={selecting} items={items} onClose={()=>setSelecting(null)}/> : <>
      <ActivityHeader {...{from,to,monthly,items,matches,type,day,pickDay}}
        select={()=>setSelecting('')}
        filters={()=>{rememberFilters(snapshot); choosePeriod(true)}}
        change={p=>{setFrom(p.start);setTo(p.end);pickDay('');setCustomDates(false);setSelecting(null)}}/>
      <div className="activity-body">
      <div className="activity-search">
      <label className="relative block min-w-0 flex-1">
        <span className="sr-only">Search transactions</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-[18px] -translate-y-1/2 text-ink2" aria-hidden />
        <input type="search" className="h-11 w-full pl-10 text-base" placeholder={activeFilters?'Search':'Search transactions'} value={q} onChange={(e) => {pickDay('');setQ(e.target.value)}} />
      </label>
        <button type="button" className="flex min-h-11 items-center gap-1 px-3" aria-haspopup="dialog" aria-expanded={showFilters} onClick={() => {rememberFilters(snapshot); setShowFilters(true)}}>
          <SlidersHorizontal className="size-[18px]" aria-hidden /><span className="sr-only">Filters{activeFilters ? `, ${activeFilters} on` : ''}</span>
          {activeFilters > 0 && <span aria-hidden className="filter-count">{activeFilters}</span>}
        </button>
      </div>
      <nav aria-label="Transaction type" className="activity-types">
        {quick.map(o=><button key={o.value} aria-pressed={type===o.value} onClick={()=>{setType(o.value);pickDay('')}}>{o.value==='transfers'?'Transfers':o.label}</button>)}
      </nav>
      {(day || activeFilters>0) && <AppliedFilters
        filters={[
          ...(day?[{label:fmt.date(day),clear:()=>pickDay('')}]:[]),
          ...chips.filter(([,label])=>label).map(([key,label,clear])=>({label,clear,removeLabel:key==='tag'?'Remove tag filter '+tag:'Remove '+label}))
        ]}
        reset={activeFilters ? clear : ()=>pickDay('')} resetLabel="Reset filters"/>}
      {periodOnly&&<Sheet open title="Activity period" done onClose={dismissFilters}>{dateError && <p role="alert">{dateError}</p>}{dateControls}</Sheet>}
      <Sheet open={showFilters} onClose={dismissFilters} title="Filters" done
        footer={
          <div>
          {filterError && <p role="alert" className="pb-2 text-sm font-semibold">{filterError}</p>}
          <div className="filter-footer">
            {(activeFilters > 0 || day || type!=='all') && <button type="button" className="btn" aria-label="Clear filters" onClick={clear}>Reset</button>}
            <button type="button" className="btn btn-primary flex-1" disabled={!!filterError} onClick={dismissFilters}>{filterError ? "Check filters" : <>Show {items.length} {items.length === 1 ? 'transaction' : 'transactions'}</>}</button>
          </div></div>
        }>
        <div id="filters" className="filter-form"><CurrencySwitch />
          <details className="saved-views">
            <summary className="cursor-pointer py-3 font-semibold">Saved filters · {activityViews.length}</summary>
            {activityViews.map(v=><div key={v.name} className="flex items-center justify-between">
              <button className="min-h-11 text-accent" onClick={()=>applyView(v.filters)}>{v.name}</button>
              <button className="chip" aria-label={'Delete filter '+v.name} onClick={()=>storeViews(activityViews.filter(x=>x.name!==v.name))}>Delete</button>
            </div>)}
            <div className="filter-save">
              <input className="input min-w-0 flex-1" aria-label="Filter name" placeholder="Name this view" maxLength={48} value={viewName} onChange={e=>nameView(e.target.value)}/>
              <button className="btn" disabled={!!filterError||!viewName.trim()||activityViews.some(v=>v.name===viewName.trim())} onClick={()=>storeViews([...activityViews,{name:viewName.trim(),filters:snapshot}])}>Save filters</button>
            </div>
            <p className="muted text-xs">On this device, including search and exact dates. Use a unique name.</p>
          </details>
          {dateControls}
          <ChipGroup title="Type" value={type} options={TYPE_OPTIONS} onChange={setType}/>
          <ChipGroup title="Review" value={review} onChange={setReview} options={[{value:'',label:'Any'},{value:'unreviewed',label:'Needs review'},{value:'reviewed',label:'Reviewed'}]}/>
          <ChipGroup title="Frequency" value={frequency} onChange={setFrequency} options={[{value:'',label:'Any'},{value:'recurring',label:'Recurring'},{value:'one-time',label:'One-time'}]}/>
          <fieldset className="mb-5"><legend className="font-semibold">Days of week</legend>
            <div className="weekday-picker">{dayNames.map((d,i)=>{
              const k=String(i),selected=weekdays.includes(k);
              return <button key={k} className="chip" aria-label={d} aria-pressed={selected} onClick={()=>setDays(selected?weekdays.replace(k,''):weekdays+k)}>{d.slice(0,3)}</button>;
            })}</div>
          </fieldset>
          {currency && <button type="button" className="btn" onClick={() => setCurrency('')}>Remove {currency} filter</button>}
          {tagOptions.length > 0 && <label className="block py-3">
            <span className="label">Tag</span>
            <select className="input" value={tag} onChange={e => setTag(e.target.value)}>
              <option value="">All tags</option>
              {tagOptions.map(t => <option key={t} value={t}>#{t}</option>)}
            </select>
          </label>}
          <fieldset className="mb-5"><legend className="mb-2 font-bold">Category</legend>
            <div className="category-choices">
              <button className="chip" aria-pressed={!ids.length} onClick={()=>categories([])}>All</button>
              {L.state.categories.filter(c=>!c.isArchived||ids.includes(c.id)).sort((a,b)=>a.type.localeCompare(b.type)||a.sortOrder-b.sortOrder).map(c=>
                <button key={c.id} className="chip" aria-pressed={ids.includes(c.id)} onClick={()=>categories(ids.includes(c.id)?ids.filter(id=>id!==c.id):[...ids,c.id])}>{c.name}{c.type==='income'?' (income)':''}</button>)}
            </div>
          </fieldset>
          <ChipGroup title="Account" value={accountId} onChange={setAccountId}
            options={[{ value: '', label: 'All' }, ...L.state.accounts.filter((a) => (!separate || a.currencyCode === L.base) && (!a.isArchived || a.id === accountId)).sort((a, b) => a.sortOrder - b.sortOrder).map((a) => ({ value: a.id, label: a.name }))]} />
          <fieldset className="min-w-0">
            <legend className="mb-2.5 text-[17px] font-bold">Amount</legend>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex min-w-0 flex-col">
                <label htmlFor="filter-min" className="label">Minimum amount</label>
                <AmountInput id="filter-min" className="input" inputMode="decimal" currency={currency || L.base} commit={setMin}
                  placeholder="Any" value={min} onChange={(e) => setMin(e.target.value)} />
              </div>
              <div className="flex min-w-0 flex-col">
                <label htmlFor="filter-max" className="label">Maximum amount</label>
                <AmountInput id="filter-max" className="input" inputMode="decimal" currency={currency || L.base} commit={setMax}
                  placeholder="Any" value={max} onChange={(e) => setMax(e.target.value)} />
              </div>
            </div>
          </fieldset>
        </div>
      </Sheet>
      <p className="sr-only" aria-live="polite">{items.length} {items.length === 1 ? 'entry' : 'entries'}</p>
      {items.length ? <RowActions.Provider value={{refunds,select:setSelecting,expand,expanded,similar:i=>{
        clear();setType('all');setQ('');expand('');setMerchant(i.entry.merchant||i.entry.payer||'');
        if(!separate)setCurrency(i.currency);
        document.querySelector('#main')?.scrollTo({top:0});
      }}}><TxList hideDailyNet hideTime items={items} swipe pageKey="activity" /></RowActions.Provider> : (
        <Card><EmptyState icon={<SearchX className="size-6" aria-hidden />} title={calendarItems.length ? 'No matches' : 'No transactions yet'}
          action={(calendarItems.length > 0 || activeFilters > 0 || q) ? (
            <button type="button" className="btn" onClick={() => { setQ(''); setType('all'); clear(); }}>Show all transactions</button>
          ) : undefined}>{calendarItems.length ? 'Try a different search or clear the filters.' : 'Tap + to record your first income, expense or transfer.'}</EmptyState></Card>
      )}
    </div></>} </div>
  );
}
