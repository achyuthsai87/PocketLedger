import { useEntryForm, type EntrySource } from './useEntryForm';
import { useEntrySuggestions } from './useEntrySuggestions';
import { useEntryNavigation } from './useEntryNavigation';
import { useEntryPayment } from './useEntryPayment';
import { useEntryAttachments } from './useEntryAttachments';
import { EntryAttachments } from './EntryAttachments';
import { useEntrySubmission, TITLES } from './useEntrySubmission';
import {readItem} from '@/domain/itemMemo';
import {ItemList,ItemEditor} from './ExpenseItems';
import type {SplitRow} from './entryForm';
import {convertMinor} from '@/app/rates';
import { useTools } from '@/app/deviceTools';
import { TagPicker } from './TagPicker';
import { parseTags } from '@/domain/tags';
import { entryDate, useEntryDraft } from '@/app/draft';
import { useDirty } from '@/app/modalLayer';
import { createElement, useContext, useRef, useState } from 'react';
import { ArrowLeftRight, CalendarDays, ChevronRight, LayoutGrid, FileText, Plus, SlidersHorizontal, Store, Trash2, Type, User } from 'lucide-react';
import { CategoryEditor } from '@/components/CategoryEditor';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Segmented, Sheet, Switch } from '@/components/ui';
import { KeypadPreference } from '@/components/AmountInput';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { toInputString } from '@/domain/money';
import { ACCOUNT_TYPES } from '@/domain/types';
import { accountLine, entriesById, linesByEntry } from '@/domain/journal';
import { matchName } from '@/domain/merchants';
import { refundableRemaining } from '@/domain/validation';
import { amountOf, readLastUsed, type EntryForm, type EntryMode } from './entryForm';

import { AccountSheet } from '@/features/accounts/AccountSheet';
import { AccountPicker, accountIcon, CategoryPicker, CategoryTile, categoryIcon, useRankedCategories } from './EntryPickers';
import { addDays, displayClockTime } from '@/domain/dates';
import { EntryPad, PadSegment } from './EntryPad';
import './entry.css';


export function EntrySheet({ init, editId, restored, onClose }: EntrySource & { onClose: () => void }) {
  const L = useLedger();
  const fmt = useFmt();
  const { toast } = useUI();
  const { state, settings, today, accountsById } = L;
  const editing = !!editId;
  const tools=useTools();
  const [repeat,setRepeat] = useState<'recurring' | 'subscription' | null>(null);
  const { form: f, setForm: setF, edited, titleOf, baseUpdatedAt, scope, dateTouched, setDateTouched } =
    useEntryForm({ init, editId, restored }, tools.primary);
  const [expression,setExpression]=useState('');
  const { picker, trigger, panel, form, back, openPicker, more, setMore, showDetails } = useEntryNavigation();
  const attachments = useEntryAttachments(init, f.receipt, showDetails);
  const { photos, unlink, storage, checkingPhoto, attach } = attachments;
  const tags = parseTags(f.tags);
  const displayDate = entryDate(f, today, editing || dateTouched);
  const calculator = useContext(KeypadPreference);
  const [keypad,setKeypad] = useState(calculator && !editing && !restored &&
    (!init?.amount || !!init.fromStatement) && !init?.receipt &&
    !init?.receiptPhotos && !init?.sharedPhoto && !init?.statementId && !init?.toAccountId &&
    ['expense','income','transfer'].includes(f.mode));
  const [suggesting,setSuggesting]=useState(false);
  const [details, setDetails] = useState(!!init?.receiptPhotos);
  // A new account made from the picker opens over this sheet and comes back selected.
  const [newPart, setNewPart] = useState<number | null>(null);
  const [addingAccount, setAddingAccount] = useState(false);
  const changed = useDirty(f);
  const dirty = unlink || !!restored || changed || photos[0] !== f.receipt || photos.length > 1;
  const recovery = useEntryDraft(f, dirty, dateTouched, editId, baseUpdatedAt, restored);
  const close = () => { recovery.clear(); onClose(); };
  const singleAmount=useRef('');
  const [itemIndex, setItemIndex] = useState<number | null>(null);
  // Pickers and the item editor replace the sheet. Only a fresh entry should rise.
  const [returnedFromItem, setReturnedFromItem] = useState(false);
  function openItem(index: number | null) {
    if (index === null) setReturnedFromItem(true);
    setItemIndex(index);
  }
  const returning = trigger !== null || returnedFromItem;
  const itemized=f.mode==='expense' && f.splitOn && (keypad || !!f.itemized || f.splits.some(r=>readItem(r.memo)));
  const keySeq = useRef(f.splits.reduce((max, row) => Math.max(max, row.key), 100));
  const set = <K extends keyof EntryForm>(k: K, v: EntryForm[K]) => {
    if (keypad) setErrors({});
    if (k === 'date') setDateTouched(true);
    if (k === 'amount') setExpression('');
    setF((p) => ({ ...p, [k]: v }));
  };

  const active = state.accounts.filter(a => (!a.isArchived && (!scope || a.currencyCode === scope)) || a.id === f.accountId || a.id === f.toAccountId).sort((a,b) => a.sortOrder - b.sortOrder);
  const acc = accountsById.get(f.accountId);
  const iou = !editing && f.mode === 'transfer' ? f.iou : undefined;
  const toAcc = accountsById.get(f.toAccountId);
  const cur = acc?.currencyCode ?? scope ?? settings.baseCurrency;
  const { merchants, payers, suggestions, preferred, preferredCategory, rule } =
    useEntrySuggestions(state, f.merchant, active, tools.rules);
  const other = picker === 'toAccountId' ? acc : f.mode === 'transfer' ? toAcc : undefined;
  const hasCash = state.accounts.some(a => a.accountType === 'cash' && !a.isArchived);
  const catType = f.mode === 'income' ? 'income' : 'expense';
  const cats = state.categories.filter((c) => c.type === catType && (!c.isArchived || c.id === f.categoryId)).sort((a, b) => a.sortOrder - b.sortOrder);
  const ranked = useRankedCategories(catType, f.categoryId);
  const original = f.refundOfId ? entriesById(state.entries).get(f.refundOfId) : undefined;
  const originalCurrency = original ? accountLine(linesByEntry(state.postings).get(original.id) ?? [])?.currencyCode ?? cur : cur;

  const { cardHelp, payingBill, loanDue } = useEntryPayment(f.mode, toAcc, displayDate, editId);

  const splitTotal = (() => {
    let s = 0;
    for (const r of f.splits) {
      const a = amountOf(r.amount, cur, settings.locale, { optional: true });
      s += a.minor ?? 0;
    }
    return s;
  })();
  const amountMinor = amountOf(f.amount, cur, settings.locale, { optional: true }).minor ?? 0;
  const quote=toAcc && tools.rates?.[cur+'/'+toAcc.currencyCode];
  const inverse=toAcc && tools.rates?.[toAcc.currencyCode+'/'+cur];
  const suggested=toAcc && convertMinor(amountMinor,cur,toAcc.currencyCode,quote?.value??(inverse?1/inverse.value:0));
  const paidMinor = amountMinor + (amountOf(f.interest, cur, settings.locale, { optional: true }).minor ?? 0);

  const { errors, setErrors, busy, submit } = useEntrySubmission({
    form: f, currency: cur, editId, edited, baseUpdatedAt, titleOf, statementId: payingBill?.statement.id,
    dateTouched, itemized, keypad, repeat, recovery, attachments, showDetails, setDetails, setMore, close,
  });

  const modeOptions = (['expense', 'income', 'transfer'] as EntryMode[]).map((m) => ({ value: m, label: TITLES[m] }));
  const isLiabilityDest = !!toAcc && ACCOUNT_TYPES[toAcc.accountType].liability;
  const title = iou ? 'Money ' + iou : editing ? `Edit ${TITLES[f.mode].toLowerCase()}` : f.mode === 'transfer' && isLiabilityDest ? 'Debt payment' : `New ${TITLES[f.mode].toLowerCase()}`;

  const usual = (match: ReturnType<typeof matchName>) => {
    const cat = match?.categoryId ? state.categories.find((c) => c.id === match.categoryId && c.type === catType && !c.isArchived) : undefined;
    if (!match || !cat || f.splitOn || f.categoryId === cat.id) return null;
    return (
      <p className="row rounded-xl bg-chip px-3 py-2 text-sm">
        <span>Usually {cat.name} ({match.count} time{match.count === 1 ? '' : 's'})</span>
        <button type="button" className="btn btn-ghost" onClick={() => set('categoryId', cat.id)}>Use {cat.name}</button>
      </p>
    );
  };

  const sourceLabel = iou === 'borrowed' ? 'To' : f.mode === 'transfer' ? 'From' : f.mode === 'income' ? 'Received in' : f.mode === 'refund' ? 'Refunded to' : f.mode === 'adjustment' ? 'Account' : 'Paid from';
  const destLabel = isLiabilityDest ? 'Pay toward' : 'To';
  const pickerTitle = picker === 'categoryId' ? 'Choose category' : picker === 'date' ? 'Date' : picker === 'toAccountId' ? destLabel : sourceLabel;
  const cross = !!(toAcc && cur !== toAcc.currencyCode);
  const cardCurrency = toAcc?.currencyCode ?? cur;
  const paymentField = cross ? 'toAmount' : 'amount';
  const shortcuts = [
    { label: 'Minimum', amount: payingBill?.remainingMinimumMinor ?? 0 },
    { label: 'Statement', amount: payingBill?.remainingMinor ?? 0 },
    { label: 'Full balance', amount: cardHelp?.snap.owedMinor ?? 0 },
  ].filter(x => x.amount > 0);
  const action = iou ? 'Save money ' + iou : editing ? 'Save changes' : f.mode === 'transfer' && isLiabilityDest ? 'Record payment' : `Save ${TITLES[f.mode].toLowerCase()}`;
  const price = amountMinor > 0 ? fmt.money(amountMinor, cur) : '';
  const yesterday = addDays(today, -1);
  const dateLabel = displayDate === today ? 'Today' : displayDate === yesterday ? 'Yesterday' : displayDate ? fmt.date(displayDate) : 'Choose date';
  function currencyChanged(id: string) {
    const next = accountsById.get(id)?.currencyCode ?? scope ?? settings.baseCurrency;
    if (next === cur) return false;
    singleAmount.current='';
    setExpression('');
    if (f.amount || expression || f.splits.some(row => row.amount)) {
      toast(`Currency changed to ${next}. Enter the amount again.`);
    }
    return true;
  }
  const pick = (id: string) => {
    if (keypad) setErrors({});
    if (picker === 'toAccountId' && id !== f.toAccountId) {
      setF(p => ({ ...p, toAccountId: id, statementId: '', toAmount: '', interest: '', extraPrincipal: '' }));
    } else if (picker === 'accountId' && id !== f.accountId && currencyChanged(id)) {
      // Never reinterpret a payment shortcut as an amount in another currency.
      setF(p => ({ ...p, accountId: id, amount: '', splits: p.splits.map(row => ({...row, amount:''})), toAmount: '', fee: '', interest: '', extraPrincipal: '' }));
    } else if (picker) set(picker, id);
    back();
  };
  const accountRow = (key: 'accountId' | 'toAccountId', label: string) => {
    const account = accountsById.get(f[key]);
    const Icon = accountIcon(account);
    return <>
      <button type="button" className="entry-row" onClick={() => openPicker(key)} aria-label={label + " " + (account?.name ?? "Choose account")} aria-invalid={!!errors[key]}>
        <Icon aria-hidden />{label}<strong>{account ? account.name + (account.currencyCode === settings.baseCurrency ? '' : ' · ' + account.currencyCode) : 'Choose account'}</strong><ChevronRight aria-hidden />
      </button>
      {errors[key] && <p role="alert" className="text-sm text-bad">{errors[key]}</p>}
    </>;
  };
  const selectedCategory = ranked.find(c => c.id === f.categoryId);
  const canCategorize = f.mode !== 'transfer' && f.mode !== 'adjustment' && !f.splitOn;
  const SymbolIcon = canCategorize ? (selectedCategory ? categoryIcon(selectedCategory.iconKey) : LayoutGrid) : ArrowLeftRight;
  const showSchedule = !editing && !f.splitOn && (f.mode === 'expense' || f.mode === 'income');
  const dateRow = <>
    <div className="entry-when">
      <button type="button" aria-label={'Date '+dateLabel} onClick={() => openPicker('date')}><CalendarDays aria-hidden />{dateLabel}</button>
      <input aria-label="Time" type="time" value={f.transactionTime ?? ''} onChange={e=>set('transactionTime',e.target.value || undefined)} />
    </div>
    {(errors.date || errors.transactionTime) && <p role="alert" className="text-sm text-bad">{errors.date || errors.transactionTime}</p>}
  </>;
  const extra = [f.pending && 'Pending', f.splitOn && !itemized && 'Split', tags.length > 0 && tags.length + ' tags', f.mode === 'transfer' && f.fee && 'Fee'].filter(Boolean).join(' · ');
  const Segment=keypad?PadSegment:Segmented;
  const types = <Segment label="Entry type" value={f.mode} options={modeOptions} onChange={m => {
            if (m === f.mode) return;
            if ((f.itemized || itemized) && f.splits.length && !window.confirm('Switch transaction type and discard these items?')) return;
            setRepeat(null);
            if (init?.fromStatement) {
              const incoming = m === 'transfer' && init.mode === 'income';
              const accountId = incoming ? '' : init.accountId ?? '';
              const resetAmount = currencyChanged(accountId);
              setErrors({});
              setF(p => ({ ...p, mode:m, iou:undefined, categoryId:'',
                accountId, amount:resetAmount ? '' : p.amount,
                toAccountId:incoming ? init.accountId ?? '' : '',
                merchant:m === 'expense' ? p.merchant || p.payer || init.merchant || '' : '',
                payer:m === 'income' ? p.payer || p.merchant || init.payer || '' : '',
                statementId:'', toAmount:'', interest:'', extraPrincipal:'', fee:'',
                itemized:undefined, splitOn:false, splits:[] }));
              return;
            }
            const last = readLastUsed()[m];
            const accountId = (m==='expense' ? active.find(a=>a.id===tools.primary)?.id : undefined) ?? active.find(a => a.id === last?.accountId)?.id ?? (active.length === 1 ? active[0]?.id : '') ?? '';
            const resetAmount = currencyChanged(accountId);
            const categoryId = state.categories.find(c => !c.isArchived && c.id === last?.categoryId && c.type === m)?.id ?? '';
            setErrors({});
            setF(p => ({ ...p, mode: m, amount: resetAmount ? '' : p.amount, iou: undefined, categoryId, accountId, toAccountId: '', statementId: '', toAmount: '', interest: '', extraPrincipal: '', fee: '', merchant: '', payer: '', itemized:undefined, splitOn: false, splits: [] }));
          }} />;
  const transferTypes = <Segment label="Transfer type" value={iou ?? 'between'}
              options={[{value:'between',label:'Accounts'}, {value:'lent',label:'Lent'}, {value:'borrowed',label:'Borrowed'}]}
              onChange={kind=>{
                if (kind === (iou ?? 'between')) return;
                setErrors({});
                setF(p=>({...p, iou:kind === 'between' ? undefined : kind,
                  accountId: acc && ['cash','checking','savings'].includes(acc.accountType) ? acc.id : '',
                  toAccountId:'', toAmount:'', fee:'', interest:'', extraPrincipal:'', statementId:'', pending:false}));
              }} />;
  function updateItems(rows:SplitRow[],next=false){
    rows=rows.map((row,i)=>({...row,memo:row.memo?.replace(/^Item \d+:/,'Item '+(i+1)+':')}));
    const total=rows.reduce((sum,r)=>sum+(amountOf(r.amount,cur,settings.locale).minor??0),0);
    setErrors({});
    setF(p=>({...p,itemized:true,splits:rows,amount:rows.length?toInputString(total,cur):''}));
    openItem(next?rows.length:null);
  }
  const list=<ItemList rows={f.splits} cats={cats} open={openItem} money={s=>fmt.money(amountOf(s,cur,settings.locale).minor??0,cur)}/>;
  const editor = (
      <form ref={form} data-pad-details={keypad?f.mode:undefined} hidden={!!picker} className={picker ? 'hidden' : trigger ? 'entry-form sheet-pop' : 'entry-form'} onSubmit={e => { e.preventDefault(); if (keypad) setMore(false); else if (!picker) void submit(); }} noValidate>

        {!keypad && <>
        {!editing && (f.mode === 'expense' || f.mode === 'income' || f.mode === 'transfer') && (
          types
        )}
        {f.mode === 'refund' && <p className="muted text-sm">Money back for a purchase. It reduces spending in its category and is never counted as income.</p>}
        {f.mode === 'adjustment' && <p className="muted text-sm">Corrects a balance to match your bank. Adjustments aren’t counted as income or spending.</p>}

        <div className="entry-hero">
          {canCategorize ? <button type="button" className="entry-symbol" aria-label="All categories" onClick={()=>openPicker('categoryId')}>{createElement(SymbolIcon, {'aria-hidden':true})}</button> : <span className="entry-symbol">{createElement(SymbolIcon, {'aria-hidden':true})}</span>}
          <div className="min-w-0 flex-1">
            {itemized?<output className="tnum text-2xl font-bold">{fmt.money(splitTotal,cur)}</output>:<MoneyField big autoCents={!editing} label="Amount" value={f.amount} onChange={(v) => set('amount', v)} currency={cur} error={errors.amount} autoFocus={!editing && !init?.receiptPhotos} />}
            {canCategorize && (selectedCategory
              ? <CategoryTile compact selected c={selectedCategory} pick={()=>openPicker('categoryId')} />
              : <button type="button" className="entry-choice" onClick={()=>openPicker('categoryId')}>Choose category<ChevronRight aria-hidden className="size-4" /></button>)}
          </div>
        </div>
        {errors.categoryId && <p role="alert" className="text-sm text-bad">{errors.categoryId}</p>}
        <div className="entry-meta">
          <label className="entry-group entry-editor entry-text min-h-11">
            <input aria-label="Title" className="min-w-0 flex-1 bg-transparent text-base"
              placeholder="Title" enterKeyHint="done"
              value={f.transactionTitle ?? ''} maxLength={120} autoComplete="off"
              onChange={e=>set('transactionTitle', e.target.value || undefined)} />
            <Type aria-hidden />
          </label>
          {errors.transactionTitle && <p role="alert" className="text-sm text-bad">{errors.transactionTitle}</p>}
          {dateRow}
        </div>
        </>}
        {cardHelp && acc && shortcuts.length > 0 && (
          <div className="entry-grid payment-options" aria-label="Payment amount shortcuts">
            {shortcuts.map(({ label, amount }) => <button key={label} type="button"
              aria-pressed={amountOf(f[paymentField], cardCurrency, settings.locale).minor === amount}
              onClick={() => set(paymentField, toInputString(amount, cardCurrency))}>
              {label} <strong>{fmt.money(amount, cardCurrency)}</strong>
            </button>)}
          </div>
        )}
        {f.mode === 'transfer' ? (
          <>
            {!editing && !keypad && transferTypes}
            {iou ? <div className="entry-group">
              <label className="entry-row entry-text"><input aria-label="Person" maxLength={40} placeholder="Person" value={f.person ?? ''} onChange={e=>set('person',e.target.value)} /><User aria-hidden /></label>
              {accountRow('accountId', iou === 'lent' ? 'From' : 'To')}
              <label className="entry-row">Due date<input type="date" aria-label="Due date (optional)" min={displayDate} value={f.due ?? ''} onChange={e=>set('due',e.target.value)} /></label>
            </div> : <div className="entry-group">{accountRow('accountId', sourceLabel)}{accountRow('toAccountId', destLabel)}</div>}
            {acc && toAcc && acc.currencyCode !== toAcc.currencyCode && (
              <MoneyField label={`Amount received in ${toAcc.currencyCode}`} value={f.toAmount} onChange={(v) => set('toAmount', v)} currency={toAcc.currencyCode} error={errors.toAmount} hint="Enter exactly what arrived; the exchange rate is stored with the transfer." />
            )}
            {cross && toAcc && !!suggested && <button type="button" className="btn" onClick={()=>set('toAmount',toInputString(suggested,toAcc.currencyCode))}>Use estimate · {fmt.money(suggested,toAcc.currencyCode)} ({quote?.date??inverse?.date})</button>}
            {payingBill && (
              <div className="entry-accent flex items-start gap-2 rounded-2xl px-3 py-2.5 text-[15px]">
                <FileText className="mt-0.5 size-4 flex-none" aria-hidden />
                <p>{payingBill.status === 'paid'
                  ? <>Your {fmt.date(payingBill.statement.statementDate, 'short')} bill is paid. This goes toward newer spending.</>
                  : <>Pays your {fmt.date(payingBill.statement.statementDate, 'short')} bill: {fmt.money(payingBill.remainingMinor, cardCurrency)} left, due {fmt.date(payingBill.statement.dueDate, 'short')}{payingBill.remainingMinimumMinor ? `, minimum ${fmt.money(payingBill.remainingMinimumMinor, cardCurrency)}` : ''}.</>}</p>
              </div>
            )}
            {cardHelp && <p className="muted text-center text-xs">Records a transfer. No money is sent.</p>}
            {isLiabilityDest && toAcc?.accountType !== 'credit_card' && (
              <MoneyField label="Interest included (optional)" value={f.interest} onChange={v => set('interest', v)} currency={cur} error={errors.interest} hint="Only the rest reduces what you owe." />
            )}
            {isLiabilityDest && toAcc?.accountType !== 'credit_card' && !!toAcc?.debt?.nextPaymentDate && acc?.currencyCode === toAcc.currencyCode && (
              <MoneyField label="Extra principal included (optional)" value={f.extraPrincipal ?? ''} onChange={v => set('extraPrincipal', v)} currency={cur} error={errors.extraPrincipal}
                hint={loanDue && paidMinor > loanDue.amountMinor
                  ? `This is ${fmt.money(paidMinor - loanDue.amountMinor, cur)} more than the ${fmt.money(loanDue.amountMinor, cur)} due ${fmt.date(loanDue.dueDate, 'short')}. Enter the part that is extra principal. Left empty, it pays later payments ahead.`
                  : 'Lowers the loan, but your next payment stays due.'} />
            )}
          </>
        ) : (
          <>
            {f.mode === 'adjustment' && (
              <Segmented label="Direction" value={f.direction} onChange={(v) => set('direction', v)} options={[{ value: 'in', label: 'Increase balance' }, { value: 'out', label: 'Decrease balance' }]} />
            )}
            {itemized && !keypad && (f.splits.length?list:<button type="button" className="btn" onClick={()=>openItem(0)}>Add first item</button>)}
            {f.mode === 'expense' && f.splitOn && !itemized && (
              <fieldset className="flex flex-col gap-2">
                <legend className="label">Split across categories</legend>
                {f.splits.map((r, i) => (
                  <div key={r.key} className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <select className="input" aria-label={`Part ${i + 1} category`} value={r.categoryId} onChange={(e) => {
                        if (e.target.value === '__new__') setNewPart(r.key);
                        else set('splits', f.splits.map(x => x.key === r.key ? { ...x, categoryId: e.target.value } : x));
                      }}>
                        <option value="">Category</option>
                        <option value="__new__">＋ New category</option>
                        {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div className="w-32"><MoneyField label={`Part ${i + 1} amount`} value={r.amount} currency={cur} onChange={(v) => set('splits', f.splits.map((x) => (x.key === r.key ? { ...x, amount: v } : x)))} /></div>
                    <button type="button" className="btn btn-ghost px-2" aria-label={`Remove part ${i + 1}`} onClick={() => set('splits', f.splits.filter((x) => x.key !== r.key))}><Trash2 className="size-4" aria-hidden /></button>
                  </div>
                ))}
                <div className="row">
                  <button type="button" className="btn btn-ghost -ml-2" onClick={() => set('splits', [...f.splits, { key: ++keySeq.current, categoryId: '', amount: '' }])}><Plus className="size-4" aria-hidden /> Add part</button>
                  <span className={`tnum text-sm ${amountMinor - splitTotal === 0 ? 'text-good' : 'text-ink2'}`} aria-live="polite">
                    {amountMinor - splitTotal === 0 ? 'Adds up exactly' : `${fmt.money(Math.abs(amountMinor - splitTotal), cur)} ${amountMinor - splitTotal > 0 ? 'left to assign' : 'too much'}`}
                  </span>
                </div>
                {errors.splits && <p role="alert" className="text-[13px] text-bad">{errors.splits}</p>}
              </fieldset>
            )}
            {f.mode === 'refund' && original && (
              <p className="rounded-xl bg-chip px-3 py-2 text-sm">
                Refund of {original.merchant || 'a purchase'} on {fmt.date(original.date, 'short')} · up to {fmt.money(refundableRemaining(original, state, editId), originalCurrency)} refundable
              </p>
            )}
            {errors.refundOfId && <p role="alert" className="text-[13px] text-bad">{errors.refundOfId}</p>}
          </>
        )}
        {f.mode !== 'transfer' && <>
          <div className="entry-group entry-party">
          {showSchedule && <label className="entry-row entry-schedule">
            Schedule
            <select aria-label="Schedule" value={f.pending ? 'pending' : repeat ?? (displayDate > today ? 'upcoming' : 'default')}
              onChange={e => {
                const choice = e.target.value;
                setRepeat(choice === 'subscription' || choice === 'recurring' ? choice : null);
                set('pending', choice === 'pending');
                if (choice === 'default' && displayDate > today) set('date', today);
                if (choice === 'upcoming' && displayDate <= today) set('date', addDays(today, 1));
              }}>
              <option value="default">Default</option>
              <option value="upcoming">Upcoming</option>
              <option value="recurring">Recurring</option>
              {f.mode === 'expense' && <option value="subscription">Subscription</option>}
              <option value="pending">Pending</option>
            </select>
            <ChevronRight aria-hidden />
          </label>}
          {showSchedule && repeat && <p className="muted px-4 pb-2 text-xs">After saving, review the next date and frequency.</p>}
          {showSchedule && f.pending && <p className="muted px-4 pb-2 text-xs">Excluded from balances and reports until posted.</p>}
          {!keypad && accountRow('accountId', sourceLabel)}
          {f.mode !== 'adjustment' && !(keypad && itemized) && (
            <label className="entry-row entry-text">
              {keypad && <span>{f.mode==='income'?'Payer':'Merchant'}</span>}
              {f.mode === 'income' ?
                <input aria-label="Payer (optional)" id="payer" placeholder={keypad?"Add name":"Payer"} list="payer-list" value={f.payer} onChange={e => set('payer', e.target.value)} maxLength={80} autoComplete="off" /> :
                <input aria-label="Merchant (optional)" id="merchant" placeholder={keypad?"Add name":"Merchant"} list="merchant-list" value={f.merchant} onChange={e => set('merchant', e.target.value)} maxLength={80} autoComplete="off" />}
              {!keypad && <Store aria-hidden />}
            </label>
          )}
          <datalist id="merchant-list">{merchants.slice(0, 50).map(m => <option key={m.name} value={m.name} />)}</datalist>
          <datalist id="payer-list">{payers.slice(0, 50).map(m => <option key={m.name} value={m.name} />)}</datalist>
          {f.mode==='expense' && !f.splitOn && preferred && (preferred.id!==f.accountId || (preferredCategory && preferredCategory.id!==f.categoryId)) &&
            <button type="button" className="btn" onClick={()=>{currencyChanged(preferred.id); setF(p=>({...p,accountId:preferred.id,categoryId:preferredCategory?.id??p.categoryId,amount:cur===preferred.currencyCode?p.amount:'',statementId:''}))}}>
              Use {preferred.name}{preferredCategory?' · '+preferredCategory.name:''} · {rule?'Merchant rule':'Last used'}
            </button>}
          {(errors.merchant || errors.payer) && <p role="alert" className="text-bad">{errors.merchant || errors.payer}</p>}
          {(f.mode === 'expense' || f.mode === 'refund') && usual(matchName(merchants, f.merchant))}
          {f.mode === 'income' && usual(matchName(payers, f.payer))}
          {errors.statementId && <p className="text-bad text-sm" role="alert">{errors.statementId}</p>}
          </div>
        </>}
        <div className="entry-notes-tools">
        <div className="entry-group entry-notes">
          <div className="entry-editor min-w-0"><textarea ref={keypad?el=>{if(el){el.style.height='auto';el.style.height=el.scrollHeight+'px'}}:undefined} id="notes" rows={2} className="block w-full resize-none bg-transparent px-4 py-3 text-base" aria-label="Notes (optional)" placeholder="Notes" value={f.notes} onChange={e=>set('notes',e.target.value)} maxLength={500} /></div>
          {errors.notes && <p role="alert" className="text-sm text-bad">{errors.notes}</p>}
        </div>
        {!keypad && <button type="button" aria-expanded={details} className="entry-more muted flex min-h-11 items-center justify-center gap-2 text-sm font-semibold" onClick={()=>setDetails(!details)}>
          <SlidersHorizontal className="size-4" aria-hidden /><span>{details ? 'Hide options' : 'More options'}{extra && ' · ' + extra}</span>
        </button>}
        </div>
        {(keypad || details) && <>
          <TagPicker selected={tags} suggestions={suggestions} error={errors.tags}
            onChange={values => set('tags', values.join(', '))} />
          {!iou && <><label className={keypad?"pad-budget":"block"}>Budget tracking
            <select className="input" value={f.excludeBudget ? 'none' : f.assignedBudget ?? ''} onChange={e => {
              const id = e.target.value;
              setF(p => ({ ...p, excludeBudget: id === 'none', assignedBudget: id && id !== 'none' ? id : undefined }));
            }}>
              <option value="">Automatic</option>
              <option value="none">Exclude from all budgets</option>
              {L.plans.budgets.filter(b => b.rules?.manual && b.currencyCode === accountsById.get(f.accountId)?.currencyCode).map(b =>
                <option key={b.id} value={b.id}>Also count in {b.rules?.name}</option>)}
            </select>
          </label>
          {f.mode === 'transfer' && (
            <MoneyField label="Fee (optional)" value={f.fee} onChange={(v) => set('fee', v)} currency={cur} error={errors.fee} hint="Charged by your bank for this transfer; counted as spending." />
          )}
          <div className={keypad?"pad-options":"flex flex-col divide-y divide-line rounded-2xl border border-line px-3"}>
          {!keypad && f.mode==='expense' && (!f.splitOn || itemized) &&
            <Switch label="Itemized" checked={itemized} onChange={on=>{
              if(!on && f.splits.length && !window.confirm('Keep only the total and discard item details?'))return;
              setRepeat(null);
              setF(p=>({...p,splitOn:on,itemized:on,removeItems:!on && editing,categoryId:p.categoryId||p.splits[0]?.categoryId||'',amount:on?'':p.amount,splits:[]}));
            }}/>}
          {!keypad && !itemized && f.mode === 'expense' && (
            <Switch label="Split across categories" checked={f.splitOn} onChange={(on) => {setRepeat(null); setF((p) => ({ ...p, splitOn: on, categoryId: on ? '' : p.categoryId, splits: on && p.splits.length < 2 ? [{ key: ++keySeq.current, categoryId: p.categoryId, amount: '' }, { key: ++keySeq.current, categoryId: '', amount: '' }] : p.splits }))}} />
          )}
          {!showSchedule && f.mode !== 'adjustment' && <Switch label="Pending" hint="Not yet cleared by the bank. Left out of balances and reports until posted." checked={f.pending} onChange={(v) => set('pending', v)} />}
        </div></>}
        </>}
        <EntryAttachments attachments={attachments} linked={!!edited?.receiptRef} busy={busy} keypad={keypad} />
        {errors.form && <p role="alert" className="rounded-xl bg-bad-t px-3 py-2 text-sm text-bad">{errors.form}</p>}
        {keypad && <button type="button" className="min-h-11 text-accent font-semibold" onClick={()=>{setKeypad(false);setMore(false)}}>Full editor</button>}
        {!keypad && !editing && !repeat && details && (f.mode === 'expense' || f.mode === 'income') &&
          <button type="button" className="btn" disabled={busy} onClick={() => void submit(true)}>Save and add another</button>}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
  );
  if(itemIndex!==null) return <ItemEditor key={itemIndex} index={itemIndex} cats={ranked} initial={f.categoryId} rows={f.splits} currency={cur} locale={settings.locale}
    cancel={()=>openItem(null)} remove={()=>updateItems(f.splits.filter((_,i)=>i!==itemIndex))}
    commit={(row,next)=>{const rows=f.splits.slice();rows[itemIndex]={...row,key:row.key||++keySeq.current};updateItems(rows,next)}}/>;
  if (keypad && !picker) {
    const first=itemized && !f.splits.length;
    const ids=[...new Set(f.splits.map(r=>r.categoryId))];
    const categoryText=ids.length>1?ids.length+' categories':cats.find(c=>c.id===ids[0])?.name||'From items';
    const query = f.transactionTitle?.trim().toLowerCase();
    const income = f.mode === 'income';
    const matches = (income ? payers : merchants).filter(({name, count}) =>
      name.length <= 80 && (query ? name.toLowerCase().includes(query) : count >= 2)
    ).slice(0, 3);
    const time=f.transactionTime && displayClockTime(f.transactionTime,settings.locale);
    const summary=[extra,repeat,photos.length>0 && (storage==='none'?'Attachment will be discarded':storage==='local'&&photos.length>1?'Only first page attached':'Attachment'),cross && 'Exchange'].filter(Boolean).join(' · ');
    return <>
      <EntryPad returning={returning} title={title} mode={f.mode} currency={cur} locale={settings.locale}
        amount={f.amount} expression={expression} setAmount={(v,x)=>{set('amount',v);setExpression(x)}} types={types}
        busy={busy||checkingPhoto} dirty={dirty} cancel={close} details={showDetails}
        summary={summary} error={Object.values(errors)[0]} list={itemized?list:undefined} first={first}
        action={first?'Add first item':itemized?action+', '+f.splits.length+(f.splits.length===1?' item':' items'):action}
        save={()=>first?openItem(0):void submit(false)} attach={file=>void attach(file)}
        attachment={typeof photos[0]==='string'?'Receipt':photos[0]?.name??''}
        chips={<>
          {f.mode==='transfer' ? <button type="button" onClick={()=>openPicker('accountId')}><small>{sourceLabel}</small><span>{acc?.name||'Choose'}</span></button> :
            itemized ? <div className="category-summary"><small>Category</small><span>{categoryText}</span></div> :
            <button type="button" onClick={()=>openPicker('categoryId')}><small>Category</small>
              <span>{selectedCategory && !f.splitOn && createElement(SymbolIcon,{size:15,'aria-hidden':true})}{selectedCategory?.name||'Choose'}</span></button>}
          {iou ? <button type="button" onClick={()=>showDetails('[aria-label="Person"]')}><small>Person</small><span>{f.person||'Choose'}</span></button> :
            f.mode==='transfer' ? <button type="button" onClick={()=>openPicker('toAccountId')}><small>{destLabel}</small><span>{toAcc?.name||'Choose'}</span></button> :
            <button type="button" onClick={()=>openPicker('accountId')}><small>{sourceLabel}</small><span>{acc?.name||'Choose'}</span></button>}
          <button type="button" aria-label={'Date '+dateLabel} onClick={()=>openPicker('date')}><small>{dateLabel}</small><span>{time||'Set time'}</span></button>
        </>}>
        {itemized?<input aria-label="Merchant" placeholder="Add merchant" value={f.merchant} maxLength={80} onChange={e=>set('merchant',e.target.value)}/>:<input aria-label="Title" placeholder="Add title" maxLength={120} autoComplete="off" enterKeyHint="done"
          value={f.transactionTitle??''} onFocus={()=>setSuggesting(true)} onBlur={()=>setSuggesting(false)}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)e.currentTarget.blur()}}
          onChange={e=>set('transactionTitle',e.target.value||undefined)}/>}
        {f.mode==='expense' && <PadSegment label="Expense format" value={itemized?'items':'single'} options={[{value:'single',label:'Single'},{value:'items',label:'Itemized'}]} onChange={v=>{
          if((v==='items')===itemized)return;
          if(v==='items')singleAmount.current=f.amount;
          setErrors({});setRepeat(null);setExpression('');
          setF(p=>({...p,itemized:v==='items'?true:undefined,splitOn:v==='items',amount:v==='items'?(p.splits.length?toInputString(splitTotal,cur):''):p.amount||singleAmount.current,categoryId:p.categoryId||p.splits[0]?.categoryId||''}));
        }}/>}
        {f.mode==='transfer' && transferTypes}
      {!init?.manual && suggesting && f.mode!=='transfer' && !f.merchant && !f.payer && matches.length > 0 &&
        <div role="group" aria-label="From your ledger" className="pad-matches">
          <p className="text-sm text-white/80">From your ledger</p>
          {matches.map(({name, categoryId}) => {
            const saved = income ? undefined : tools.rules?.find(r => r.merchant.toLowerCase() === name.toLowerCase());
            const category = cats.find(c => !c.isArchived && c.id === (init?.categoryId || saved?.category || categoryId));
            return <button type="button" key={name}
              className="flex min-h-12 w-full items-center justify-between gap-3 text-left"
              onPointerDown={e=>e.preventDefault()} onClick={() => {
                setF(p => ({ ...p, transactionTitle: name, [income ? 'payer' : 'merchant']: name,
                  categoryId: category?.id ?? p.categoryId }));
                setSuggesting(false);
              }}>
              <strong className="truncate">{name}</strong>
              <span className="truncate text-sm text-white/80">{category?.name}</span>
            </button>;
          })}
        </div>}
      </EntryPad>
      {more && <Sheet open swipeBack title="Details" done busy={checkingPhoto} onClose={()=>setMore(false)}>{editor}</Sheet>}
      {newPart!==null && <CategoryEditor type="expense" onClose={()=>setNewPart(null)}
        onSaved={id=>set('splits',f.splits.map(x=>x.key===newPart?{...x,categoryId:id}:x))}/>}
      {addingAccount && <AccountSheet onClose={()=>setAddingAccount(false)} onSaved={pick}/>}
    </>;
  }
  return (<>
    <Sheet open returning={!picker && returning} dirty={dirty} busy={busy || checkingPhoto} entry={picker ? 'picker' : 'form'} onClose={picker ? back : close} title={picker ? pickerTitle : cardHelp && !editing ? 'Pay ' + toAcc?.name : title}
      footer={!picker && <button type="button" className="btn btn-primary w-full" disabled={busy || checkingPhoto} onClick={() => void submit()}>{busy ? 'Saving…' : <>{action}{price && ' · ' + price}{f.pending && ' · Pending'}</>}</button>}>
      {picker && <div tabIndex={-1} ref={panel} className="sheet-push outline-none">
        {picker === 'date' ? <>
          <div className="entry-group">
            {[today, yesterday].map(d => <button type="button" key={d} className="entry-row" aria-pressed={displayDate === d} onClick={() => pick(d)}>{d === today ? 'Today' : 'Yesterday'}<strong>{fmt.date(d)}</strong></button>)}
          </div>
          {keypad && <label className="entry-row">Time<input aria-label="Time" type="time" value={f.transactionTime??''} onChange={e=>set('transactionTime',e.target.value||undefined)}/></label>}
          <label className="entry-label" htmlFor="date">Other date</label>
          <input id="date" type="date" className="input" value={displayDate} min={acc?.openingDate} onChange={e => set('date', e.target.value)} />
          <button type="button" className="btn btn-primary mt-4 w-full" onClick={back}>Done</button>
        </> : picker === 'categoryId' ? <CategoryPicker type={catType} items={ranked} value={f.categoryId} onPick={pick} /> :
          <AccountPicker accounts={active.filter(a => iou ? ['cash','checking','savings'].includes(a.accountType) : !other || (a.id !== other.id && (editing || !settings.tracking || a.currencyCode === other.currencyCode)))}
            value={f[picker]} onPick={pick} context={(f.mode === 'income' ? f.payer : f.mode === 'transfer' ? '' : f.merchant) || TITLES[f.mode]} amount={price}
            addCash={hasCash || editing ? undefined : {
              currency: other?.currencyCode ?? scope ?? settings.baseCurrency,
              date: displayDate && displayDate < today ? displayDate : today,
              create: (openingMinor) => repo.createAccount(getDb(), { name: 'Cash', accountType: 'cash', currencyCode: other?.currencyCode ?? scope ?? settings.baseCurrency, openingBalanceMinor: openingMinor, openingDate: displayDate && displayDate < today ? displayDate : today }),
            }}
            onAddAccount={editing ? undefined : () => setAddingAccount(true)} />}
      </div>}
      {!keypad && editor}
    </Sheet>
    {newPart !== null && <CategoryEditor type="expense" onClose={() => setNewPart(null)}
      onSaved={id => set('splits', f.splits.map(x => x.key === newPart ? { ...x, categoryId: id } : x))} />}
    {addingAccount && <AccountSheet onClose={() => setAddingAccount(false)} onSaved={pick} />}
  </>);
}
