import type { EntryFormInit } from '../transactions/entryForm';
import { addMonths } from '@/domain/dates';
import { useAction } from '@/app/useAction';
import { useDirty } from '@/app/modalLayer';
import { useRef, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Field, Segmented, Sheet, Switch } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import { deleteRule, saveRule, setRulePaused } from '@/data/recurring';
import { FREQUENCY_LABEL } from '@/domain/recurring';
import { parseMoneyInput, parseMoneyMessage, toInputString } from '@/domain/money';
import { ACCOUNT_TYPES, type PaymentFrequency, type RecurringKind } from '@/domain/types';
import { ValidationError } from '@/domain/validation';

export function RuleSheet({ id, onClose, subscription = false, seed }: { seed?: EntryFormInit; subscription?: boolean; id?: string; onClose: () => void }) {
  const L = useLedger();
  const { toast, confirm } = useUI();
  const existing = id ? L.recurring.find((r) => r.id === id) : undefined;
  const used = !!existing && existing.handled.length > 0;
  const firstAccount = L.state.accounts.find((a) => !a.isArchived && (!subscription || a.currencyCode === L.base) && !ACCOUNT_TYPES[a.accountType].liability)?.id ?? '';
  const [f, setF] = useState({
    name: existing?.name ?? seed?.merchant ?? seed?.payer ?? '',
    kind: (existing?.kind ?? seed?.mode ?? 'expense') as RecurringKind,
    accountId: existing?.accountId ?? seed?.accountId ?? firstAccount,
    toAccountId: existing?.toAccountId ?? '',
    amount: existing ? toInputString(existing.amountMinor, L.accountsById.get(existing.accountId)?.currencyCode ?? L.base) : seed?.amount ?? '',
    categoryId: existing?.categoryId ?? seed?.categoryId ?? '',
    frequency: (existing?.frequency ?? 'monthly') as PaymentFrequency,
    startDate: existing?.startDate ?? (seed?.date ? addMonths(seed.date,1) : L.today),
    endDate: existing?.endDate ?? '',
    isSubscription: existing?.isSubscription ?? subscription,
  });
  const deletion = useAction();
  const dirty = useDirty(f);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const account = L.accountsById.get(f.accountId);
  const currency = account?.currencyCode ?? L.base;
  const usable = L.state.accounts.filter((a) => !a.isArchived || a.id === f.accountId || a.id === f.toAccountId);
  const sources = f.kind === 'expense' ? usable : usable.filter((a) => f.kind === 'transfer' || !ACCOUNT_TYPES[a.accountType].liability);
  const cats = L.state.categories.filter((c) => c.type === f.kind && (!c.isArchived || c.id === f.categoryId)).sort((a, b) => a.sortOrder - b.sortOrder);

  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const r = parseMoneyInput(f.amount, currency, L.settings.locale);
      if (!r.ok) throw new ValidationError({ amountMinor: parseMoneyMessage(r.error, currency) });
      await saveRule(getDb(), {
        name: f.name, kind: f.kind, accountId: f.accountId, toAccountId: f.kind === 'transfer' ? f.toAccountId || null : null, amountMinor: r.minor,
        categoryId: f.kind === 'transfer' ? null : f.categoryId || null, isSubscription: f.kind === 'expense' && f.isSubscription, frequency: f.frequency, startDate: f.startDate, endDate: f.endDate || null,
      }, { id, today: L.today });
      toast(existing ? 'Rule updated' : 'Rule added');
      onClose();
    } catch (e) {
      if (e instanceof ValidationError) setErrors(e.fields);
      else toast('Couldn’t save the rule. Nothing was changed.', { tone: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function remove() {
    if (!existing) return;
    const ok = await confirm({ title: 'Delete this rule?', message: 'Transactions it already recorded stay in your accounts. Only the repeating reminder goes.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    await deleteRule(getDb(), existing.id);
    toast('Rule deleted');
    onClose();
  }

  return (
    <Sheet open dirty={dirty} busy={busy || deletion.busy} onClose={onClose} title={existing ? 'Edit recurring' : 'New recurring'}
      footer={<div className="flex gap-2">
        {existing && <button type="button" className="btn btn-danger" disabled={busy || deletion.busy} onClick={() => void deletion.run(remove)}>Delete</button>}
        <button type="button" className="btn btn-primary flex-1" onClick={save} disabled={busy || deletion.busy}>Save</button>
      </div>}>
      <div className="space-y-4">
        <Field label="Name" htmlFor="r-name" error={errors.name}><input id="r-name" className="input" value={f.name} placeholder="Rent, Netflix, Paycheck…" onChange={(e) => set('name', e.target.value)} data-autofocus={existing ? undefined : ''} /></Field>
        {used ? <p className="muted text-[13px]">Type, repeat and first date are fixed because you’ve already recorded or skipped dates of this rule.</p> : (
          <Segmented label="Type" value={f.kind} onChange={(k) => setF((p) => ({ ...p, kind: k, categoryId: '' }))} options={[{ value: 'expense', label: 'Bill' }, { value: 'income', label: 'Income' }, { value: 'transfer', label: 'Transfer' }]} />
        )}
        <MoneyField label="Amount" value={f.amount} onChange={(v) => set('amount', v)} currency={currency} error={errors.amountMinor} hint="You can confirm a different amount each time it’s due." />
        <Field label={f.kind === 'income' ? 'Paid into' : f.kind === 'transfer' ? 'From' : 'Paid from'} htmlFor="r-acc" error={errors.accountId}>
          <select id="r-acc" className="input" value={f.accountId} onChange={(e) => set('accountId', e.target.value)}>
            {sources.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        {f.kind === 'transfer' ? (
          <Field label="To (an account, or a card or loan you’re paying)" htmlFor="r-to" error={errors.toAccountId}>
            <select id="r-to" className="input" value={f.toAccountId} onChange={(e) => set('toAccountId', e.target.value)}>
              <option value="">Choose…</option>
              {usable.filter((a) => a.id !== f.accountId && a.currencyCode === currency).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
        ) : (
          <Field label="Category" htmlFor="r-cat" error={errors.categoryId}>
            <select id="r-cat" className="input" value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
              <option value="">Choose…</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Repeats" htmlFor="r-freq" error={errors.frequency}>
          <select id="r-freq" className="input" value={f.frequency} disabled={used} onChange={(e) => set('frequency', e.target.value as PaymentFrequency)}>
            {(Object.keys(FREQUENCY_LABEL) as PaymentFrequency[]).map((k) => <option key={k} value={k}>{FREQUENCY_LABEL[k]}</option>)}
          </select>
        </Field>
        {f.kind === 'expense' && <Switch checked={f.isSubscription} onChange={(v) => set('isSubscription', v)} label="This is a subscription" hint="Lists it under Subscriptions with its yearly cost." />}
        <div className="grid grid-cols-2 gap-3">
          <Field label="First due" htmlFor="r-start" error={errors.startDate}><input id="r-start" type="date" className="input" value={f.startDate} disabled={used} onChange={(e) => set('startDate', e.target.value)} /></Field>
          <Field label="Ends (optional)" htmlFor="r-end" error={errors.endDate}><input id="r-end" type="date" className="input" value={f.endDate} onChange={(e) => set('endDate', e.target.value)} /></Field>
        </div>
        {existing && <Switch label="Pause this rule" hint="No new due dates appear while it’s paused." checked={existing.isPaused} onChange={(v) => { void setRulePaused(getDb(), existing.id, v).then(() => toast(v ? 'Paused' : 'Resumed')); }} />}
      </div>
    </Sheet>
  );
}
