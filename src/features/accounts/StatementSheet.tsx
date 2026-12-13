import { useRef, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Field, Sheet } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { addDays, addMonths, makeDate, parts } from '@/domain/dates';
import { parseMoneyInput, parseMoneyMessage, toInputString } from '@/domain/money';
import { ValidationError } from '@/domain/validation';

export function StatementSheet({ accountId, id, onClose }: { accountId: string; id?: string; onClose: () => void }) {
  const L = useLedger();
  const { toast, confirm } = useUI();
  const acc = L.accountsById.get(accountId);
  const existing = id ? L.state.statements.find((s) => s.id === id) : undefined;
  const cur = acc?.currencyCode ?? L.base;
  const d = acc?.debt ?? {};
  const guessClose = (() => {
    if (!d.statementCloseDay) return L.today;
    const { y, m } = parts(L.today);
    const c = makeDate(y, m, Math.min(d.statementCloseDay, 28));
    return c > L.today ? addMonths(c, -1) : c;
  })();
  const [f, setF] = useState({
    statementDate: existing?.statementDate ?? guessClose,
    dueDate: existing?.dueDate ?? (d.paymentDueDay ? addMonths(guessClose, 1, d.paymentDueDay) : addDays(guessClose, 25)),
    balance: existing ? toInputString(existing.statementBalanceMinor, cur) : '',
    min: existing ? toInputString(existing.minimumPaymentMinor, cur) : '',
    interest: existing?.interestChargedMinor ? toInputString(existing.interestChargedMinor, cur) : '',
    fees: existing?.feesChargedMinor ? toInputString(existing.feesChargedMinor, cur) : '',
    notes: existing?.notes ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  if (!acc) return null;

  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    const e: Record<string, string> = {};
    const m = (k: string, text: string, optional: boolean) => {
      if (optional && !text.trim()) return 0;
      const r = parseMoneyInput(text, cur, L.settings.locale);
      if (!r.ok) { e[k] = parseMoneyMessage(r.error, cur); return 0; }
      return r.minor;
    };
    const input = {
      accountId, statementDate: f.statementDate, dueDate: f.dueDate,
      statementBalanceMinor: m('balance', f.balance, false), minimumPaymentMinor: m('min', f.min, true),
      interestChargedMinor: m('interest', f.interest, true), feesChargedMinor: m('fees', f.fees, true), notes: f.notes,
    };
    try {
      if (Object.keys(e).length) throw new ValidationError({});
      await repo.saveStatement(getDb(), input, existing?.id);
      toast(existing ? 'Statement updated' : 'Statement added');
      onClose();
    } catch (err) {
      if (err instanceof ValidationError) {
        const map: Record<string, string> = { statementBalanceMinor: 'balance', minimumPaymentMinor: 'min', interestChargedMinor: 'interest', feesChargedMinor: 'fees' };
        for (const [k, v] of Object.entries(err.fields)) e[map[k] ?? k] = e[map[k] ?? k] ?? v;
        setErrors({ ...e });
      } else setErrors({ form: 'Couldn’t save the statement.' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const remove = async () => {
    if (!existing || !(await confirm({ title: 'Delete this statement?', message: 'Payments linked to it are kept but no longer counted toward it.', confirmLabel: 'Delete', danger: true }))) return;
    await repo.deleteStatement(getDb(), existing.id);
    toast('Statement deleted');
    onClose();
  };

  return (
    <Sheet open onClose={onClose} title={existing ? 'Edit statement' : `New statement · ${acc.name}`}
      footer={<div className="flex gap-2">{existing && <button type="button" className="btn btn-danger" onClick={() => void remove()}>Delete</button>}<button type="button" className="btn btn-primary flex-1" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save statement'}</button></div>}>
      <form className="flex flex-col gap-4" onSubmit={(ev) => { ev.preventDefault(); void save(); }} noValidate>
        <p className="muted text-sm">Copy these from your card statement. Earlier statements are kept as history.</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Closing date" htmlFor="st-close" error={errors.statementDate}><input id="st-close" type="date" className="input" value={f.statementDate} onChange={(ev) => set('statementDate', ev.target.value)} /></Field>
          <Field label="Payment due date" htmlFor="st-due" error={errors.dueDate}><input id="st-due" type="date" className="input" value={f.dueDate} onChange={(ev) => set('dueDate', ev.target.value)} /></Field>
          <MoneyField label="Statement balance" value={f.balance} onChange={(v) => set('balance', v)} currency={cur} error={errors.balance} />
          <MoneyField label="Minimum payment" value={f.min} onChange={(v) => set('min', v)} currency={cur} error={errors.min} />
          <MoneyField label="Interest charged (optional)" value={f.interest} onChange={(v) => set('interest', v)} currency={cur} error={errors.interest} hint="For reference. Record the charge itself as an expense in “Interest charges” so it counts once." />
          <MoneyField label="Fees charged (optional)" value={f.fees} onChange={(v) => set('fees', v)} currency={cur} error={errors.fees} />
        </div>
        <Field label="Notes (optional)" htmlFor="st-notes"><input id="st-notes" className="input" value={f.notes} maxLength={500} onChange={(ev) => set('notes', ev.target.value)} /></Field>
        {errors.form && <p role="alert" className="text-sm text-bad">{errors.form}</p>}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Sheet>
  );
}

export function AdjustSheet({ accountId, onClose }: { accountId: string; onClose: () => void }) {
  const L = useLedger();
  const { toast } = useUI();
  const acc = L.accountsById.get(accountId);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(L.today);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!acc) return null;
  const liability = acc.accountType === 'credit_card' || ['personal_loan', 'student_loan', 'auto_loan', 'installment_loan', 'other_debt'].includes(acc.accountType);
  const save = async () => {
    if (busy) return;
    const r = parseMoneyInput(amount, acc.currencyCode, L.settings.locale);
    if (!r.ok) { setError(parseMoneyMessage(r.error, acc.currencyCode)); return; }
    setBusy(true);
    try {
      const id = await repo.adjustBalance(getDb(), acc.id, liability ? -r.minor : r.minor, date, 'Reconciled with statement');
      toast(id ? 'Balance adjusted' : 'Already matches — nothing to adjust');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t adjust the balance.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose} title={`Reconcile ${acc.name}`} footer={<button type="button" className="btn btn-primary w-full" disabled={busy} onClick={() => void save()}>Set balance</button>}>
      <div className="flex flex-col gap-4">
        <p className="muted text-sm">Enter the balance your bank shows. PocketLedger records the difference as a balance adjustment, which never counts as income or spending.</p>
        <MoneyField label={liability ? 'Amount owed per your statement' : 'Balance per your bank'} value={amount} onChange={setAmount} currency={acc.currencyCode} error={error} autoFocus />
        <Field label="As of" htmlFor="adj-date"><input id="adj-date" type="date" className="input" value={date} min={acc.openingDate} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
    </Sheet>
  );
}
