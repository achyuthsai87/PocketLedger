import { useMemo, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Field, Segmented, Sheet, Switch } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { cardSnapshot, statementProgress, statementsFor } from '@/domain/debt';
import { toInputString } from '@/domain/money';
import { ACCOUNT_TYPES, type Account } from '@/domain/types';
import { accountLine, linesByEntry } from '@/domain/journal';
import { matchName, nameSuggestions } from '@/domain/merchants';
import { refundableRemaining, ValidationError, type EntryDraft, type TransferDraft } from '@/domain/validation';
import { amountOf, emptyForm, FIELD_MAP, formFromRecords, readLastUsed, rememberLastUsed, type EntryForm, type EntryFormInit, type EntryMode } from './entryForm';

const TITLES: Record<EntryMode, string> = { expense: 'Expense', income: 'Income', transfer: 'Transfer', refund: 'Refund', adjustment: 'Balance adjustment' };

function AccountSelect({ id, label, value, onChange, accounts, error, exclude }: { id: string; label: string; value: string; onChange: (v: string) => void; accounts: Account[]; error?: string; exclude?: string }) {
  const groups: [string, Account[]][] = [
    ['Cash & bank', accounts.filter((a) => ACCOUNT_TYPES[a.accountType].cls === 'cash')],
    ['Credit cards', accounts.filter((a) => a.accountType === 'credit_card')],
    ['Loans & debts', accounts.filter((a) => ['loan', 'other_debt'].includes(ACCOUNT_TYPES[a.accountType].cls))],
    ['Investments & assets', accounts.filter((a) => ['investment', 'other_asset'].includes(ACCOUNT_TYPES[a.accountType].cls))],
  ];
  return (
    <Field label={label} error={error} htmlFor={id}>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error}>
        <option value="">Choose an account</option>
        {groups.filter(([, list]) => list.length).map(([g, list]) => (
          <optgroup key={g} label={g}>
            {list.filter((a) => a.id !== exclude).map((a) => <option key={a.id} value={a.id}>{a.name}{a.currencyCode ? ` · ${a.currencyCode}` : ''}</option>)}
          </optgroup>
        ))}
      </select>
    </Field>
  );
}

export function EntrySheet({ init, editId, onClose }: { init?: EntryFormInit; editId?: string; onClose: () => void }) {
  const L = useLedger();
  const fmt = useFmt();
  const { toast } = useUI();
  const { state, settings, today, accountsById } = L;
  const editing = !!editId;

  const [f, setF] = useState<EntryForm>(() => {
    if (editing) return formFromRecords(state, today, editId) ?? emptyForm(today);
    const mode = init?.mode ?? 'expense';
    const last = readLastUsed()[mode] ?? {};
    const active = state.accounts.filter((a) => !a.isArchived);
    const okAcc = (id?: string) => (id && active.some((a) => a.id === id) ? id : '');
    const okCat = (id?: string) => (id && state.categories.some((c) => c.id === id && !c.isArchived) ? id : '');
    const only = active.length === 1 ? active[0]?.id : '';
    return {
      ...emptyForm(today), mode,
      accountId: okAcc(init?.accountId) || okAcc(last.accountId) || only || '',
      toAccountId: okAcc(init?.toAccountId) || (mode === 'transfer' ? okAcc(last.toAccountId) : ''),
      categoryId: okCat(init?.categoryId) || okCat(last.categoryId),
      refundOfId: init?.refundOfId ?? '',
      statementId: init?.statementId ?? '',
      amount: init?.amount ?? '',
      merchant: init?.merchant ?? '',
      payer: init?.payer ?? '',
      notes: init?.notes ?? '',
    };
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const keySeq = useRef(100);
  const set = <K extends keyof EntryForm>(k: K, v: EntryForm[K]) => setF((p) => ({ ...p, [k]: v }));

  const active = state.accounts.filter((a) => !a.isArchived || a.id === f.accountId || a.id === f.toAccountId);
  const acc = accountsById.get(f.accountId);
  const toAcc = accountsById.get(f.toAccountId);
  const cur = acc?.currencyCode ?? settings.baseCurrency;
  const catType = f.mode === 'income' ? 'income' : 'expense';
  const merchants = useMemo(() => nameSuggestions(state, 'merchant'), [state]);
  const payers = useMemo(() => nameSuggestions(state, 'payer'), [state]);
  const cats = state.categories.filter((c) => c.type === catType && (!c.isArchived || c.id === f.categoryId)).sort((a, b) => a.sortOrder - b.sortOrder);
  const original = f.refundOfId ? state.entries.find((e) => e.id === f.refundOfId) : undefined;
  const originalCurrency = original ? accountLine(state.postings.filter((p) => p.entryId === original.id))?.currencyCode ?? cur : cur;

  // Card payment helpers: what is owed, and what the latest statement still needs.
  const cardHelp = useMemo(() => {
    if (f.mode !== 'transfer' || !toAcc || toAcc.accountType !== 'credit_card') return null;
    const bal = L.balances.get(toAcc.id) ?? 0;
    const snap = cardSnapshot(toAcc, bal, today);
    const sts = statementsFor(toAcc.id, state.statements);
    const lines = linesByEntry(state.postings);
    const progress = sts.map((s) => statementProgress(s, state, today, settings.reminderLeadDays, lines));
    return { snap, progress };
  }, [f.mode, toAcc, L.balances, today, state, settings.reminderLeadDays]);
  const linkedProgress = cardHelp?.progress.find((p) => p.statement.id === f.statementId);

  const splitTotal = (() => {
    let s = 0;
    for (const r of f.splits) {
      const a = amountOf(r.amount, cur, settings.locale, { optional: true });
      s += a.minor ?? 0;
    }
    return s;
  })();
  const amountMinor = amountOf(f.amount, cur, settings.locale, { optional: true }).minor ?? 0;

  async function submit() {
    if (submitting.current) return; // no double submission from repeated taps
    submitting.current = true;
    setBusy(true);
    setErrors({});
    const errs: Record<string, string> = {};
    const db = getDb();
    try {
      if (f.mode === 'transfer') {
        const from = accountsById.get(f.accountId);
        const to = accountsById.get(f.toAccountId);
        const fc = from?.currencyCode ?? settings.baseCurrency;
        const a = amountOf(f.amount, fc, settings.locale);
        const ta = to && from && to.currencyCode !== from.currencyCode ? amountOf(f.toAmount, to.currencyCode, settings.locale) : { minor: null };
        const fee = amountOf(f.fee, fc, settings.locale, { optional: true });
        const interest = amountOf(f.interest, fc, settings.locale, { optional: true });
        if (a.error) errs.amount = a.error;
        if ('error' in ta && ta.error) errs.toAmount = ta.error;
        if (fee.error) errs.fee = fee.error;
        if (interest.error) errs.interest = interest.error;
        if (Object.keys(errs).length) throw new ValidationError({});
        const draft: TransferDraft = {
          fromAccountId: f.accountId, toAccountId: f.toAccountId, amountMinor: a.minor ?? 0, toAmountMinor: ta.minor,
          feeMinor: fee.minor, interestMinor: interest.minor, date: f.date, status: f.pending ? 'pending' : 'posted',
          notes: f.notes, statementId: to?.accountType === 'credit_card' && f.statementId ? f.statementId : null,
        };
        if (editId) {
          await repo.updateTransfer(db, editId, draft);
          toast('Changes saved');
        } else {
          const id = await repo.addTransfer(db, draft);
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
            return { categoryId: r.categoryId, amountMinor: s.minor ?? 0 };
          })
          : null;
        if (Object.keys(errs).length) throw new ValidationError({});
        const draft: EntryDraft = {
          type: f.mode as EntryDraft['type'], accountId: f.accountId, amountMinor: a.minor ?? 0, date: f.date,
          status: f.pending ? 'pending' : 'posted', categoryId: splits ? null : f.categoryId || null, splits,
          merchant: f.merchant, payer: f.payer, notes: f.notes, refundOfId: f.mode === 'refund' ? f.refundOfId || null : null,
          direction: f.mode === 'adjustment' ? f.direction : null,
        };
        if (editId) {
          await repo.updateEntry(db, editId, draft);
          toast('Changes saved');
        } else {
          const id = await repo.addEntry(db, draft);
          toast(`${TITLES[f.mode]} saved`, { action: { label: 'Undo', run: async () => { await repo.deleteEntry(db, id); } } });
        }
        rememberLastUsed(f.mode, { accountId: f.accountId, categoryId: f.categoryId || undefined });
      }
      onClose();
    } catch (e) {
      if (e instanceof ValidationError) {
        for (const [k, v] of Object.entries(e.fields)) {
          const target = FIELD_MAP[k] ?? 'form';
          errs[target] = errs[target] ?? v;
        }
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
  const title = editing ? `Edit ${TITLES[f.mode].toLowerCase()}` : f.mode === 'transfer' && isLiabilityDest ? 'Debt payment' : `New ${TITLES[f.mode].toLowerCase()}`;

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

  return (
    <Sheet open onClose={onClose} title={title}
      footer={<button type="button" className="btn btn-primary w-full" disabled={busy} onClick={() => void submit()}>{busy ? 'Saving…' : editing ? 'Save changes' : f.mode === 'transfer' && isLiabilityDest ? 'Record payment' : `Add ${TITLES[f.mode].toLowerCase()}`}</button>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
        {!editing && (f.mode === 'expense' || f.mode === 'income' || f.mode === 'transfer') && (
          <Segmented label="Entry type" value={f.mode} options={modeOptions} onChange={(m) => setF((p) => ({ ...p, mode: m, categoryId: (readLastUsed()[m]?.categoryId) ?? '', splitOn: false, splits: [] }))} />
        )}
        {f.mode === 'refund' && <p className="muted text-sm">Money back for a purchase. It reduces spending in its category and is never counted as income.</p>}
        {f.mode === 'adjustment' && <p className="muted text-sm">Corrects a balance to match your bank. Adjustments aren’t counted as income or spending.</p>}

        <MoneyField big autoCents={!editing} label="Amount" value={f.amount} onChange={(v) => set('amount', v)} currency={cur} error={errors.amount} autoFocus={!editing} />

        {cardHelp && (
          <div className="flex flex-wrap justify-center gap-2" aria-label="Payment amount shortcuts">
            {linkedProgress && linkedProgress.remainingMinimumMinor > 0 && <button type="button" className="chip" onClick={() => set('amount', toInputString(linkedProgress.remainingMinimumMinor, cur))}>Minimum {fmt.money(linkedProgress.remainingMinimumMinor, cur)}</button>}
            {linkedProgress && linkedProgress.remainingMinor > 0 && <button type="button" className="chip" onClick={() => set('amount', toInputString(linkedProgress.remainingMinor, cur))}>Statement {fmt.money(linkedProgress.remainingMinor, cur)}</button>}
            {cardHelp.snap.owedMinor > 0 && <button type="button" className="chip" onClick={() => set('amount', toInputString(cardHelp.snap.owedMinor, cur))}>Full balance {fmt.money(cardHelp.snap.owedMinor, cur)}</button>}
          </div>
        )}

        {f.mode === 'transfer' ? (
          <>
            <AccountSelect id="from" label="From" value={f.accountId} onChange={(v) => set('accountId', v)} accounts={active} error={errors.accountId} exclude={f.toAccountId} />
            <AccountSelect id="to" label={isLiabilityDest ? 'Pay toward' : 'To'} value={f.toAccountId} onChange={(v) => setF((p) => ({ ...p, toAccountId: v, statementId: '' }))} accounts={active} error={errors.toAccountId} exclude={f.accountId} />
            {acc && toAcc && acc.currencyCode !== toAcc.currencyCode && (
              <MoneyField label={`Amount received in ${toAcc.currencyCode}`} value={f.toAmount} onChange={(v) => set('toAmount', v)} currency={toAcc.currencyCode} error={errors.toAmount} hint="Enter exactly what arrived; the exchange rate is stored with the transfer." />
            )}
            {cardHelp && cardHelp.progress.length > 0 && (
              <Field label="Apply to statement" htmlFor="stmt" error={errors.statementId} hint="Linking a payment to a statement is how that statement is marked paid.">
                <select id="stmt" className="input" value={f.statementId} onChange={(e) => set('statementId', e.target.value)}>
                  <option value="">Not linked to a statement</option>
                  {cardHelp.progress.slice(0, 6).map((p) => (
                    <option key={p.statement.id} value={p.statement.id}>Closed {fmt.date(p.statement.statementDate, 'short')} · {fmt.money(p.remainingMinor, cur)} left · due {fmt.date(p.statement.dueDate, 'short')}</option>
                  ))}
                </select>
              </Field>
            )}
            {isLiabilityDest && toAcc?.accountType !== 'credit_card' && (
              <MoneyField label="Interest included (optional)" value={f.interest} onChange={(v) => set('interest', v)} currency={cur} error={errors.interest} hint="The interest part counts as an expense; only the rest reduces what you owe." />
            )}
            <MoneyField label="Fee (optional)" value={f.fee} onChange={(v) => set('fee', v)} currency={cur} error={errors.fee} hint="Charged by your bank for this transfer; counted as spending." />
          </>
        ) : (
          <>
            <AccountSelect id="acc" label={f.mode === 'income' ? 'Received in' : f.mode === 'refund' ? 'Refunded to' : f.mode === 'adjustment' ? 'Account' : 'Paid from'} value={f.accountId} onChange={(v) => set('accountId', v)} accounts={active} error={errors.accountId} />
            {f.mode === 'adjustment' && (
              <Segmented label="Direction" value={f.direction} onChange={(v) => set('direction', v)} options={[{ value: 'in', label: 'Increase balance' }, { value: 'out', label: 'Decrease balance' }]} />
            )}
            {f.mode !== 'adjustment' && !f.splitOn && (
              <fieldset>
                <legend className="label">Category</legend>
                <div className="flex flex-wrap gap-2">
                  {cats.map((c) => (
                    <button key={c.id} type="button" className="chip" aria-pressed={f.categoryId === c.id} onClick={() => set('categoryId', c.id)}>{c.name}</button>
                  ))}
                </div>
                {errors.categoryId && <p role="alert" className="mt-1 text-[13px] text-bad">{errors.categoryId}</p>}
              </fieldset>
            )}
            {f.mode === 'expense' && f.splitOn && (
              <fieldset className="flex flex-col gap-2">
                <legend className="label">Split across categories</legend>
                {f.splits.map((r, i) => (
                  <div key={r.key} className="flex items-end gap-2">
                    <div className="flex-1">
                      <select className="input" aria-label={`Part ${i + 1} category`} value={r.categoryId} onChange={(e) => set('splits', f.splits.map((x) => (x.key === r.key ? { ...x, categoryId: e.target.value } : x)))}>
                        <option value="">Category</option>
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
            {(f.mode === 'expense' || f.mode === 'refund') && (
              <Field label="Merchant (optional)" htmlFor="merchant" error={errors.merchant}>
                <input id="merchant" className="input" list="merchant-list" value={f.merchant} onChange={(e) => set('merchant', e.target.value)} maxLength={80} autoComplete="off" />
                <datalist id="merchant-list">{merchants.slice(0, 50).map((m) => <option key={m.name} value={m.name} />)}</datalist>
              </Field>
            )}
            {(f.mode === 'expense' || f.mode === 'refund') && usual(matchName(merchants, f.merchant))}
            {f.mode === 'income' && (
              <Field label="Payer (optional)" htmlFor="payer" error={errors.payer}>
                <input id="payer" className="input" list="payer-list" value={f.payer} onChange={(e) => set('payer', e.target.value)} maxLength={80} autoComplete="off" />
                <datalist id="payer-list">{payers.slice(0, 50).map((m) => <option key={m.name} value={m.name} />)}</datalist>
              </Field>
            )}
            {f.mode === 'income' && usual(matchName(payers, f.payer))}
          </>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Date" htmlFor="date" error={errors.date}>
            <input id="date" type="date" className="input" value={f.date} min={acc?.openingDate} onChange={(e) => set('date', e.target.value)} aria-invalid={!!errors.date} />
          </Field>
          <Field label="Notes (optional)" htmlFor="notes" error={errors.notes}>
            <input id="notes" className="input" value={f.notes} onChange={(e) => set('notes', e.target.value)} maxLength={500} autoComplete="off" />
          </Field>
        </div>

        <div className="flex flex-col divide-y divide-line rounded-2xl border border-line px-3">
          {f.mode === 'expense' && (
            <Switch label="Split across categories" checked={f.splitOn} onChange={(on) => setF((p) => ({ ...p, splitOn: on, categoryId: on ? '' : p.categoryId, splits: on && p.splits.length < 2 ? [{ key: ++keySeq.current, categoryId: p.categoryId, amount: '' }, { key: ++keySeq.current, categoryId: '', amount: '' }] : p.splits }))} />
          )}
          {f.mode !== 'adjustment' && <Switch label="Pending" hint="Not yet cleared by the bank. Left out of balances and reports until posted." checked={f.pending} onChange={(v) => set('pending', v)} />}
        </div>
        {errors.form && <p role="alert" className="rounded-xl bg-bad-t px-3 py-2 text-sm text-bad">{errors.form}</p>}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Sheet>
  );
}
