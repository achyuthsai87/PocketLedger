import {readItem} from '@/domain/itemMemo';
import {ItemList,ItemEditor} from './ExpenseItems';
import type {SplitRow} from './entryForm';
import { useSyncIfAvailable } from '@/app/sync';
import { ReceiptExport } from './ReceiptExport';
import { prepareUpload, saveWithReceipt, type PendingReceipt } from '@/data/receiptDrive';
import {convertMinor} from '@/app/rates';
import { useTools } from '@/app/deviceTools';
import { TagPicker } from './TagPicker';
import { Receipt, compressReceipt } from './Receipt';
import { parseTags, tagUsage } from '@/domain/tags';
import { entryDate, useEntryDraft, type EntryDraftSnapshot } from '@/app/draft';
import { useDirty } from '@/app/modalLayer';
import { createElement, useContext, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, CalendarDays, ChevronRight, LayoutGrid, FileText, Plus, SlidersHorizontal, Store, Trash2, Type, User } from 'lucide-react';
import { CategoryEditor } from '@/components/CategoryEditor';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Segmented, Sheet, Switch } from '@/components/ui';
import { KeypadPreference } from '@/components/AmountInput';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { cardSnapshot, statementProgress, statementsFor, upcomingPayments } from '@/domain/debt';
import { toInputString } from '@/domain/money';
import { ACCOUNT_TYPES } from '@/domain/types';
import { accountLine } from '@/domain/journal';
import { matchName, nameSuggestions, shownName } from '@/domain/merchants';
import { refundableRemaining, ValidationError, type EntryDraft, type TransferDraft } from '@/domain/validation';
import { amountOf, emptyForm, FIELD_MAP, formFromRecords, readLastUsed, rememberLastUsed, type EntryForm, type EntryFormInit, type EntryMode } from './entryForm';

import { AccountSheet } from '@/features/accounts/AccountSheet';
import { AccountPicker, accountIcon, CategoryPicker, CategoryTile, categoryIcon, useRankedCategories } from './EntryPickers';
import { addDays, clockTimeIn, displayClockTime, todayIn } from '@/domain/dates';
import { EntryPad, PadSegment } from './EntryPad';
import './entry.css';

type Picker = 'accountId' | 'toAccountId' | 'categoryId' | 'date';
const TITLES: Record<EntryMode, string> = { expense: 'Expense', income: 'Income', transfer: 'Transfer', refund: 'Refund', adjustment: 'Balance adjustment' };

export function EntrySheet({ init, editId, restored, onClose }: { restored?: EntryDraftSnapshot; init?: EntryFormInit; editId?: string; onClose: () => void }) {
  const L = useLedger();
  const fmt = useFmt();
  const { toast, openSheet } = useUI();
  const { state, settings, today, accountsById } = L;
  const editing = !!editId;
  const tools=useTools();
  const [repeat,setRepeat] = useState<'recurring' | 'subscription' | null>(null);
  // A reminder or refund may explicitly target a different tracked currency.
  const targetId = init?.toAccountId ?? init?.accountId;
  const scope = !editing && !restored && settings.tracking?.mode === 'separate'
    ? (targetId && accountsById.get(targetId)?.currencyCode) || L.base : null;
  const edited = editId ? state.entries.find(e => e.id === editId) : undefined;
  // An imported title is shown as the merchant or payer. Changing it there replaces the title too.
  const titleOf = edited && !edited.merchant && !edited.payer ? shownName(edited).slice(0, 80) : '';

  const [baseUpdatedAt] = useState(() => restored?.baseUpdatedAt ?? (editId ? state.entries.find(e => e.id === editId)?.updatedAt : undefined));
  const [dateTouched, setDateTouched] = useState(restored?.dateTouched ?? !!init?.date);
  const [f, setF] = useState<EntryForm>(() => {
    if (restored) return restored.form;
    if (editing) return formFromRecords(state, today, editId) ?? emptyForm(today);
    const mode = init?.mode ?? 'expense';
    const last = readLastUsed()[mode] ?? {};
    const active = state.accounts.filter(a => !a.isArchived && (!scope || a.currencyCode === scope));
    const okAcc = (id?: string) => (id && active.some((a) => a.id === id) ? id : '');
    const okCat = (id?: string) => (id && state.categories.some((c) => c.id === id && !c.isArchived) ? id : '');
    const only = active.length === 1 ? active[0]?.id : '';
    const source = okAcc(init?.accountId) || (mode==='expense' ? okAcc(tools.primary) : '') || okAcc(last.accountId) || only || '';
    return {
      ...emptyForm(init?.date ?? today), mode, receipt:init?.receipt, transactionTime:init?.transactionTime ?? clockTimeIn(settings.timeZone),
      accountId: mode === 'transfer' && source === init?.toAccountId ? '' : source,
      toAccountId: okAcc(init?.toAccountId) || (mode === 'transfer' ? okAcc(last.toAccountId) : ''),
      categoryId: okCat(init?.categoryId) || (init?.receiptPhotos ? '' : okCat(last.categoryId)),
      refundOfId: init?.refundOfId ?? '',
      statementId: init?.statementId ?? '',
      amount: init?.amount ?? '',
      ...(init?.items ? {splitOn:true,itemized:true,splits:init.items} : {}),
      transactionTitle: init?.transactionTitle,
      merchant: init?.merchant ?? '',
      payer: init?.payer ?? '',
      tags: init?.tags?.join(', ') ?? '',
      notes: init?.notes ?? '',
    };
  });
  // Keep originals in this sheet only, outside the persisted draft.
  const [expression,setExpression]=useState('');
  const [photos, setPhotos] = useState<(File | string)[]>(() => init?.receiptPhotos ? init.receiptPhotos : init?.sharedPhoto ? [init.sharedPhoto] : f.receipt ? [f.receipt] : []);
  const sync = useSyncIfAvailable();
  const canUpload = !!(sync?.hasBackupKey && sync.drive?.enabled && sync.connection?.key && sync.sync?.sheetId);
  const [destination, setDestination] = useState<string>();
  const storage = destination ?? (canUpload ? 'drive' : 'none');
  const [exportPages, setExportPages] = useState<string[]>([]);
  const [checkingPhoto, setCheckingPhoto] = useState(false);
  async function attach(file:File){
    setCheckingPhoto(true);
    try{
      const pages=file.type==='application/pdf'||/\.pdf$/i.test(file.name)
        ? await (await import('./receiptPdf')).attachmentPages(file) : [file];
      setPhotos(pages);
      setExportPages([]);
      setDestination(canUpload?'drive':'local');
      if(!canUpload && pages.length>1){
        showDetails('.entry-scanner');
        toast('Only the first page can be saved locally. Review the pages before saving.');
      }
    }catch{
      toast('Could not open this attachment. Try an unlocked PDF with up to 100 pages or a photo.',{tone:'error'});
    }finally{setCheckingPhoto(false)}
  }
  const [unlink, setUnlink] = useState(false);
  const tags = parseTags(f.tags);
  const suggestions = useMemo(() => tagUsage(state.entries).filter(t=>t.count).map(t=>t.name), [state.entries]);
  const displayDate = entryDate(f, today, editing || dateTouched);
  const [picker, setPicker] = useState<Picker | null>(null);
  const calculator = useContext(KeypadPreference);
  const [keypad,setKeypad] = useState(calculator && !editing && !restored && !init?.amount && !init?.receipt &&
    !init?.receiptPhotos && !init?.sharedPhoto && !init?.statementId && !init?.toAccountId &&
    ['expense','income','transfer'].includes(f.mode));
  const [more,setMore]=useState(false);
  const detailTarget=useRef<string|undefined>(undefined);
  function showDetails(target?:string){
    detailTarget.current=target;
    setMore(true);
  }
  const [suggesting,setSuggesting]=useState(false);
  const [details, setDetails] = useState(!!init?.receiptPhotos);
  // A new account made from the picker opens over this sheet and comes back selected.
  const [newPart, setNewPart] = useState<number | null>(null);
  const [addingAccount, setAddingAccount] = useState(false);
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(()=>{
    if(!more || !detailTarget.current)return;
    const field=form.current?.querySelector<HTMLElement>(detailTarget.current);
    if(!field)return;
    const frame=requestAnimationFrame(()=>{
      field.scrollIntoView({block:'nearest'});
      if(field.matches('input'))field.focus({preventScroll:true});
      detailTarget.current=undefined;
    });
    return ()=>cancelAnimationFrame(frame);
  },[more]);
  const offsets = useRef<Partial<Record<Picker | 'form', number>>>({});
  const back = useCallback(() => {
    if (picker) offsets.current[picker] = panel.current?.parentElement?.scrollTop ?? 0;
    setPicker(null);
  }, [picker]);
  useLayoutEffect(() => {
    if (picker !== 'accountId' || f.mode !== 'expense' || addingAccount) return;
    const sheet = panel.current?.closest<HTMLElement>('[role="dialog"]');
    if (!sheet) return;
    let start: Touch | undefined;
    function begin(e: TouchEvent) {
      start = e.touches.length === 1 && !(e.target as Element).closest('input,textarea,select,[contenteditable]') ? e.touches[0] : undefined;
    }
    function cancel() { start = undefined; }
    function move(e: TouchEvent) {
      const t = e.touches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.clientX;
      const dy = Math.abs(t.clientY - start.clientY);
      if (dx < -10 || (dy > 10 && dy > dx)) cancel();
    }
    function finish(e: TouchEvent) {
      const t = e.changedTouches[0];
      const origin = start;
      cancel();
      if (!origin || !t || t.identifier !== origin.identifier || e.touches.length) return;
      const dx = t.clientX - origin.clientX;
      if (dx < 65 || dx < 2 * Math.abs(t.clientY - origin.clientY)) return;
      if (e.cancelable) e.preventDefault();
      back();
    }
    sheet.addEventListener('touchstart', begin, { passive: true });
    sheet.addEventListener('touchmove', move, { passive: true });
    sheet.addEventListener('touchcancel', cancel);
    sheet.addEventListener('touchend', finish, { passive: false });
    return () => {
      sheet.removeEventListener('touchstart', begin);
      sheet.removeEventListener('touchmove', move);
      sheet.removeEventListener('touchcancel', cancel);
      sheet.removeEventListener('touchend', finish);
    };
  }, [picker, f.mode, addingAccount, back]);
  const openPicker=useCallback((which: Picker)=>{
    offsets.current.form = form.current?.parentElement?.scrollTop ?? 0;
    setTrigger(document.activeElement as HTMLElement);
    setPicker(which);
  },[]);
  useLayoutEffect(() => {
    if (picker) {
      panel.current?.focus({ preventScroll: true });
      if (panel.current?.parentElement) panel.current.parentElement.scrollTop = offsets.current[picker] ?? 0;
    } else if (form.current?.parentElement && offsets.current.form !== undefined) {
      if (trigger && form.current.contains(trigger) && trigger.tagName === 'BUTTON') trigger.focus({ preventScroll: true });
      form.current.parentElement.scrollTop = offsets.current.form;
    }
  }, [picker, trigger]);
  const changed = useDirty(f);
  const dirty = unlink || !!restored || changed || photos[0] !== f.receipt || photos.length > 1;
  const recovery = useEntryDraft(f, dirty, dateTouched, editId, baseUpdatedAt, restored);
  const close = () => { recovery.clear(); onClose(); };
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const singleAmount=useRef('');
  const [itemIndex,openItem]=useState<number|null>(null);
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
  const merchantKey=f.merchant.trim().toLowerCase();
  const rule=tools.rules?.find(r=>r.merchant.toLowerCase()===merchantKey);
  const recent=useMemo(()=>merchantKey && !rule ? state.entries.filter(e=>!e.deletedAt && e.status==='posted' && e.kind==='expense' && e.merchant?.trim().toLowerCase()===merchantKey).sort((a,b)=>b.date.localeCompare(a.date))[0]:undefined,[state,merchantKey,rule]);
  const usualAccount=rule?.account ?? (recent && accountLine(state.postings.filter(p=>p.entryId===recent.id))?.ledgerId);
  const preferred=active.find(a=>a.id===usualAccount && !a.isArchived);
  const preferredCategory=state.categories.find(c=>c.id===rule?.category && !c.isArchived && c.type==='expense');
  const other = picker === 'toAccountId' ? acc : f.mode === 'transfer' ? toAcc : undefined;
  const hasCash = state.accounts.some(a => a.accountType === 'cash' && !a.isArchived);
  const catType = f.mode === 'income' ? 'income' : 'expense';
  const merchants = useMemo(() => nameSuggestions(state, 'merchant'), [state]);
  const payers = useMemo(() => nameSuggestions(state, 'payer'), [state]);
  const cats = state.categories.filter((c) => c.type === catType && (!c.isArchived || c.id === f.categoryId)).sort((a, b) => a.sortOrder - b.sortOrder);
  const ranked = useRankedCategories(catType, f.categoryId);
  const original = f.refundOfId ? state.entries.find((e) => e.id === f.refundOfId) : undefined;
  const originalCurrency = original ? accountLine(state.postings.filter((p) => p.entryId === original.id))?.currencyCode ?? cur : cur;

  // Card payment helpers: what is owed, and what the latest statement still needs.
  const cardHelp = useMemo(() => {
    if (f.mode !== 'transfer' || !toAcc || toAcc.accountType !== 'credit_card') return null;
    const bal = L.balances.get(toAcc.id) ?? 0;
    const snap = cardSnapshot(toAcc, bal, today);
    const sts = statementsFor(toAcc.id, state.statements);
    const progress = sts.map((s) => statementProgress(s, state, today, settings.reminderLeadDays));
    return { snap, progress };
  }, [f.mode, toAcc, L.balances, today, state, settings.reminderLeadDays]);
  // A card payment pays the latest bill closed on or before its date, as the issuer applies it.
  const payingBill = cardHelp?.progress.find((p) => !!displayDate && p.statement.statementDate <= displayDate);

  // What the loan's next payment still needs, to ask what anything above it is for.
  const loanDue = useMemo(() => {
    if (editId || f.mode !== 'transfer' || !toAcc || !ACCOUNT_TYPES[toAcc.accountType].liability || toAcc.accountType === 'credit_card' || !toAcc.debt?.nextPaymentDate) return null;
    const next = upcomingPayments({ ...state, accounts: [toAcc] }, today, settings.reminderLeadDays, 366)[0];
    return next?.amountMinor ? { amountMinor: next.amountMinor, dueDate: next.dueDate } : null;
  }, [editId, f.mode, toAcc, today, state, settings.reminderLeadDays]);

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

  async function submit(another = false) {
    if(itemized && (!f.splits.length || f.splits.some(row=>!row.amount))){
      toast('Enter an amount for every item.');return;
    }
    if (checkingPhoto || submitting.current) return; // no double submission from repeated taps
    submitting.current = true;
    recovery.submitting();
    setBusy(true);
    setErrors({});
    let queued: PendingReceipt | undefined;
    const pages: string[] = [];
    const errs: Record<string, string> = {};
    const db = getDb();
    try {
      const withReceipt = <T,>(write: () => Promise<T>) => saveWithReceipt(db, queued, write);
      const prepareReceipt = async () => {
        const original = photos[0];
        if (typeof original === 'string') return { receipt: original };
        if (!original || storage === 'none') return { receiptRef: unlink ? undefined : edited?.receiptRef };
        if (storage === 'local') {
          pages.push(await compressReceipt(original));
          return { receipt: pages[0] };
        }
        if (!canUpload) throw new Error('Reconnect Drive or choose another storage option.');
        if (photos.length > 100) throw new Error('Drive receipts support up to 100 photos.');
        for (const file of photos) pages.push(typeof file === 'string' ? file : await compressReceipt(file));
        queued = await prepareUpload(db, pages);
        return { receiptRef: 'drive1:' + queued.sha256 };
      };
      // The ledger clock may still be between ticks just after local midnight.
      const date = entryDate(f, todayIn(settings.timeZone), editing || dateTouched);
      if (iou) {
        const person = f.person?.trim();
        if (!person) {if(keypad)showDetails('[aria-label="Person"]');throw Error('Enter a person’s name.');}
        if (!acc || !['cash','savings','checking'].includes(acc.accountType)) throw Error('Choose a cash, checking or savings account.');
        if (f.due && f.due < date) throw Error('The due date must be on or after the loan date.');
        const amount = amountOf(f.amount, cur, settings.locale);
        if (amount.error || !amount.minor) throw Error(amount.error || 'Enter a positive amount.');
        const attachment = await prepareReceipt();
        const lent = iou === 'lent';
        // Create the IOU and its first posting together so a failed transfer leaves no account behind.
        await withReceipt(() => db.transaction('rw', [db.accounts, db.entries, db.postings, db.categories, db.statements], async () => {
          const id = await repo.createAccount(db, {
            name: person, accountType: lent ? 'other_asset' : 'other_debt',
            currencyCode: cur, openingBalanceMinor: 0, openingDate: date,
          }, { iou: f.due ? { due: f.due } : {} });
          await repo.addTransfer(db, {
            fromAccountId: lent ? acc.id : id, toAccountId: lent ? id : acc.id,
            amountMinor: amount.minor!, date, transactionTime: f.transactionTime, transactionTitle: f.transactionTitle,
            notes: f.notes || (lent ? 'Money lent' : 'Money borrowed'), ...attachment, tags,
          });
        }));
        toast('Loan recorded in People & IOUs');
      } else if (f.mode === 'transfer') {
        const from = accountsById.get(f.accountId);
        const to = accountsById.get(f.toAccountId);
        if (!editing && settings.tracking && from && to && from.currencyCode !== to.currencyCode) {
          throw new Error('Choose two accounts in the same currency.');
        }
        const fc = from?.currencyCode ?? settings.baseCurrency;
        const a = amountOf(f.amount, fc, settings.locale);
        const ta = to && from && to.currencyCode !== from.currencyCode ? amountOf(f.toAmount, to.currencyCode, settings.locale) : { minor: null };
        const fee = amountOf(f.fee, fc, settings.locale, { optional: true });
        const interest = amountOf(f.interest, fc, settings.locale, { optional: true });
        if (a.error) errs.amount = a.error;
        if ('error' in ta && ta.error) errs.toAmount = ta.error;
        if (fee.error) errs.fee = fee.error;
        if (interest.error) errs.interest = interest.error;
        const loan = !!to && !!from && ACCOUNT_TYPES[to.accountType].liability && to.accountType !== 'credit_card' && to.currencyCode === from.currencyCode;
        const extraPrincipal = loan ? amountOf(f.extraPrincipal ?? '', fc, settings.locale, { optional: true }) : { minor: null };
        if ('error' in extraPrincipal && extraPrincipal.error) errs.extraPrincipal = extraPrincipal.error;
        if (Object.keys(errs).length) throw new ValidationError({});
        const draft: TransferDraft = {
          fromAccountId: f.accountId, toAccountId: f.toAccountId, amountMinor: a.minor ?? 0, toAmountMinor: ta.minor,
          feeMinor: fee.minor, interestMinor: interest.minor, extraPrincipalMinor: extraPrincipal.minor, date, transactionTime: f.transactionTime, transactionTitle: f.transactionTitle, status: f.pending ? 'pending' : 'posted',
          description: edited?.description, ...await prepareReceipt(), excludeBudget: f.excludeBudget, assignedBudget: f.assignedBudget, tags, notes: f.notes, statementId: to?.accountType === 'credit_card' ? payingBill?.statement.id ?? null : null,
        };
        if (editId) {
          await withReceipt(() => repo.updateTransfer(db, editId, draft, baseUpdatedAt));
          toast('Changes saved');
        } else {
          const id = await withReceipt(() => repo.addTransfer(db, draft));
          toast(to && ACCOUNT_TYPES[to.accountType].liability ? 'Payment recorded' : 'Transfer saved', { action: { label: 'Undo', run: async () => { await repo.deleteEntry(db, id); } } });
        }
        rememberLastUsed('transfer', { accountId: f.accountId, toAccountId: f.toAccountId });
      } else {
        const a = amountOf(f.amount, cur, settings.locale);
        if (a.error) errs.amount = a.error;
        const splits = f.mode === 'expense' && f.splitOn
          ? f.splits.map((r) => {
            const s = amountOf(r.amount, cur, settings.locale);
            if (s.error) errs.splits = `Split parts: ${s.error}`;
            return { categoryId: r.categoryId, note:r.memo, amountMinor: s.minor ?? 0 };
          })
          : null;
        if (Object.keys(errs).length) throw new ValidationError({});
        const draft: EntryDraft = {
          removeItems: f.removeItems,
          type: f.mode as EntryDraft['type'], accountId: f.accountId, amountMinor: a.minor ?? 0, date, transactionTime: f.transactionTime, transactionTitle: f.transactionTitle,
          status: f.pending ? 'pending' : 'posted', categoryId: splits ? null : f.categoryId || null, splits,
          description: titleOf && ![f.merchant.trim(), f.payer.trim()].includes(titleOf) ? null : edited?.description, statementId: f.mode === 'expense' && f.statementId ? f.statementId : null,
          merchant: f.merchant, payer: f.payer, ...await prepareReceipt(), excludeBudget: f.excludeBudget, assignedBudget: f.assignedBudget, tags, notes: f.notes, refundOfId: f.mode === 'refund' ? f.refundOfId || null : null,
          direction: f.mode === 'adjustment' ? f.direction : null,
        };
        if (editId) {
          await withReceipt(() => repo.updateEntry(db, editId, draft, baseUpdatedAt));
          toast('Changes saved');
        } else {
          const id = await withReceipt(() => repo.addEntry(db, draft));
          toast(`${TITLES[f.mode]} saved`, { action: { label: 'Undo', run: async () => { await repo.deleteEntry(db, id); } } });
        }
        rememberLastUsed(f.mode, { accountId: f.accountId, categoryId: f.categoryId || undefined });
      }
      if (queued) toast('Encrypted receipt saved here. Upload pending. Open the transaction to export compressed photos.');
      if (repeat && !editing && !another && !f.splitOn && !f.pending && (f.mode==='expense'||f.mode==='income')) {
        recovery.clear();
        openSheet({kind:'rule',subscription:repeat==='subscription',seed:{mode:f.mode,amount:f.amount,accountId:f.accountId,merchant:f.merchant||undefined,payer:f.payer,categoryId:f.categoryId,date}});
      } else if (another) {
        recovery.clear();
        openSheet({kind:'entry',init:{mode:f.mode,accountId:f.accountId}});
      } else close();
    } catch (e) {
      recovery.failed();
      if (e instanceof Error && (e.name === 'QuotaExceededError' || /quota exceeded/i.test(e.message))) {
        setExportPages(pages);
        setErrors({ form: 'Device storage is full. Nothing was saved. Free space and retry without clearing PocketLedger data.' });
      } else if (e instanceof ValidationError) {
        for (const [k, v] of Object.entries(e.fields)) {
          const target = FIELD_MAP[k] ?? 'form';
          errs[target] = errs[target] ?? v;
        }
        if (errs.fee || errs.interest || errs.tags) setDetails(true);
        if(keypad && (errs.splits || errs.fee || errs.toAmount || errs.tags || errs.interest || errs.notes)) setMore(true);
        setErrors(errs);
      } else {
        setErrors({ form: e instanceof Error ? e.message : 'Something went wrong. Nothing was saved.' });
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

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
        <div className="entry-group entry-scanner">
          {edited?.receiptRef && <label className="block p-3 text-sm">
            <input type="checkbox" checked={unlink} disabled={busy} onChange={e => setUnlink(e.target.checked)} /> Unlink existing Drive receipt on save. The encrypted file stays in Drive.
          </label>}
          {(!keypad || photos.length > 0) && <Receipt photos={photos} saving={busy || checkingPhoto} working={setCheckingPhoto} change={next => {
            setPhotos(next);
            setExportPages([]);
            setDestination(next.length ? storage : undefined);
          }} />}
          {photos[0] && typeof photos[0] !== 'string' && <div className="space-y-2 p-3 text-sm">
            <label>Receipt photos
              <select className="input" value={storage} disabled={busy} onChange={e => setDestination(e.target.value)}>
                <option value="none">Scan only · discard photos</option>
                <option value="drive" disabled={!canUpload}>Encrypted Drive · all photos</option>
                <option value="local">Attach first photo to ledger</option>
              </select>
            </label>
            {exportPages.length > 0 && <ReceiptExport pages={exportPages} />}
            <p className="muted">{storage === 'drive'
              ? 'Save keeps compressed pages encrypted here until Drive verifies the upload. Only the link goes into the ledger. Keep the backup password.'
              : storage === 'local' ? 'One compressed image stays on this device and is included in ledger backups and sync.'
              : 'No new photos will be saved. Only the transaction details you confirm are kept.'}</p>
            {!canUpload && <p>For cloud photos, connect Sheets and enable encrypted Drive backups in Backup &amp; sync.</p>}
            {edited?.receiptRef && storage !== 'none' && <p>Saving replaces the old receipt link. The previous file stays in Drive.</p>}
          </div>}
        </div>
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
      <EntryPad title={title} mode={f.mode} currency={cur} locale={settings.locale}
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
      {suggesting && f.mode!=='transfer' && !f.merchant && !f.payer && matches.length > 0 &&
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
      {more && <Sheet open title="Details" done busy={checkingPhoto} onClose={()=>setMore(false)}>{editor}</Sheet>}
      {newPart!==null && <CategoryEditor type="expense" onClose={()=>setNewPart(null)}
        onSaved={id=>set('splits',f.splits.map(x=>x.key===newPart?{...x,categoryId:id}:x))}/>}
      {addingAccount && <AccountSheet onClose={()=>setAddingAccount(false)} onSaved={pick}/>}
    </>;
  }
  return (<>
    <Sheet open dirty={dirty} busy={busy || checkingPhoto} entry={picker ? 'picker' : 'form'} onClose={picker ? back : close} title={picker ? pickerTitle : cardHelp && !editing ? 'Pay ' + toAcc?.name : title}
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
