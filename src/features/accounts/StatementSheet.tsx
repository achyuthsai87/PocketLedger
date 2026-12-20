import { useDirty } from '@/app/modalLayer';
import { cardMinimum } from '@/domain/debt';
import { useAction } from '@/app/useAction';
import { useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Field, Sheet } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { addDays, addMonths, makeDate, parts } from '@/domain/dates';
import { isLiabilityAccount, reconcilePreview, statementCheck } from '@/domain/reconcile';
import { parseMoneyInput, parseMoneyMessage, toInputString } from '@/domain/money';
import { ValidationError } from '@/domain/validation';

export function StatementSheet({ accountId, id, onClose }: { accountId: string; id?: string; onClose: () => void }) {
  const L = useLedger();
  const fmt = useFmt();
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
  const dirty = useDirty(f);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy } = useAction();
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  if (!acc) return null;

  async function save() {
    const e: Record<string, string> = {};
    const m = (k: string, text: string, optional: boolean) => {
      if (optional && !text.trim()) return 0;
      const r = parseMoneyInput(text, cur, L.settings.locale);
      if (!r.ok) { e[k] = parseMoneyMessage(r.error, cur); return 0; }
      return r.minor;
    };
    // A blank minimum uses the card's own rule; without one it has to be entered (0 if the statement has none).
    const minimum = () => {
      if (f.min.trim()) return m('min', f.min, false);
      const rule = cardMinimum(acc!.debt, m('balance', f.balance, false));
      if (rule === null) e.min = 'Enter the minimum from the statement (0 if there isn’t one).';
      return rule ?? 0;
    };
    const input = {
      accountId, statementDate: f.statementDate, dueDate: f.dueDate,
      statementBalanceMinor: m('balance', f.balance, false), minimumPaymentMinor: minimum(),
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
    }
  }

  const check = existing && acc ? statementCheck(acc, existing, L.state) : null;
  const post = async (which: 'interest' | 'fees') => {
    try {
      await repo.postStatementCharge(getDb(), existing?.id ?? '', which);
      toast(which === 'interest' ? 'Interest recorded' : 'Fees recorded');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t record that.', { tone: 'error' });
    }
  };

  const remove = async () => {
    if (!existing || !(await confirm({ title: 'Delete this statement?', message: 'Payments linked to it are kept but no longer counted toward it.', confirmLabel: 'Delete', danger: true }))) return;
    await repo.deleteStatement(getDb(), existing.id);
    toast('Statement deleted');
    onClose();
  };

  return (
    <Sheet open dirty={dirty} busy={busy} onClose={onClose} title={existing ? 'Edit statement' : `New statement · ${acc.name}`}
      footer={<div className="flex gap-2">{existing && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void run(remove)}>Delete</button>}<button type="button" className="btn btn-primary flex-1" disabled={busy} onClick={() => void run(save)}>{busy ? 'Saving…' : 'Save statement'}</button></div>}>
      <form className="flex flex-col gap-4" onSubmit={(ev) => { ev.preventDefault(); void run(save); }} noValidate>
        <p className="muted text-sm">Copy these from your card statement. Earlier statements are kept as history.</p>
        {check && (
          <section aria-label="Check against your records" className="rounded-2xl border border-line p-3">
            <h3 className="font-semibold">Check against your records</h3>
            <p className="mt-1 text-[15px]" role="status">
              {check.status === 'matches'
                ? <>Matches: your records show {fmt.money(check.owedPerBooksMinor, cur)} owed on {fmt.date(existing?.statementDate ?? L.today)}.</>
                : <>Your records show {fmt.money(check.owedPerBooksMinor, cur)} owed on {fmt.date(existing?.statementDate ?? L.today)}, {fmt.money(Math.abs(check.differenceMinor), cur)} {check.differenceMinor > 0 ? 'less' : 'more'} than the statement. A purchase, payment, refund or charge may be missing or entered with the wrong date.</>}
            </p>
            {([['interest', 'Interest', check.interest], ['fees', 'Fees', check.fees]] as const).filter(([, , c]) => c.chargedMinor > 0).map(([key, label, c]) => (
              <div key={key} className="row mt-2 text-[15px]">
                <span>{label} {fmt.money(c.chargedMinor, cur)} · {c.missingMinor > 0 ? <span className="text-warn">{fmt.money(c.missingMinor, cur)} not recorded</span> : 'recorded'}</span>
                {c.missingMinor > 0 && <button type="button" className="btn" disabled={busy} onClick={() => void run(() => post(key))}>Record {label.toLowerCase()}</button>}
              </div>
            ))}
          </section>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Closing date" htmlFor="st-close" error={errors.statementDate}><input id="st-close" type="date" className="input" value={f.statementDate} onChange={(ev) => set('statementDate', ev.target.value)} /></Field>
          <Field label="Payment due date" htmlFor="st-due" error={errors.dueDate}><input id="st-due" type="date" className="input" value={f.dueDate} onChange={(ev) => set('dueDate', ev.target.value)} /></Field>
          <MoneyField label="Statement balance" value={f.balance} onChange={(v) => set('balance', v)} currency={cur} error={errors.balance} />
          <MoneyField label="Minimum payment" value={f.min} onChange={(v) => set('min', v)} currency={cur} error={errors.min} />
          <MoneyField label="Interest charged (optional)" value={f.interest} onChange={(v) => set('interest', v)} currency={cur} error={errors.interest} hint="After saving, you can record it from here in one tap, so it counts once." />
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
  const fmt = useFmt();
  const { toast } = useUI();
  const acc = L.accountsById.get(accountId);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(L.today);
  const [cleared, setCleared] = useState<Set<string>>(new Set());
  const dirty = useDirty({ amount, date, cleared: [...cleared] });
  const [error, setError] = useState('');
  const { run, busy } = useAction();
  if (!acc) return null;
  const liability = isLiabilityAccount(acc);
  const cur = acc.currencyCode;
  const parsed = amount.trim() ? parseMoneyInput(amount, cur, L.settings.locale) : null;
  const bankMinor = parsed?.ok ? (liability ? -parsed.minor : parsed.minor) : null;
  const preview = reconcilePreview(acc, L.state, bankMinor ?? 0, date, cleared);
  // For a card, show amounts owed (positive) the way statements do.
  const shown = (m: number) => fmt.money(liability ? -m : m, cur);
  const diff = preview.differenceMinor;
  const toggle = (id: string) => setCleared((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = async () => {
    if (!parsed) { setError('Enter the balance your bank shows.'); return; }
    if (!parsed.ok) { setError(parseMoneyMessage(parsed.error, cur)); return; }
    try {
      const r = await repo.reconcileAccount(getDb(), acc.id, bankMinor ?? 0, date, [...cleared], 'Reconciled with statement');
      toast(r.adjustmentId ? `Balance adjusted by ${fmt.money(Math.abs(diff), cur)}` : r.cleared ? 'Matched. Cleared entries updated' : 'Already matches. Nothing to adjust');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t adjust the balance.');
    }
  };
  const label = !parsed ? 'Set balance' : diff === 0 ? (cleared.size ? 'Mark cleared' : 'Already matches') : `Record adjustment of ${fmt.money(Math.abs(diff), cur)}`;
  return (
    <Sheet open dirty={dirty} busy={busy} onClose={onClose} title={`Reconcile ${acc.name}`} footer={<button type="button" className="btn btn-primary w-full" disabled={busy || (!!parsed && diff === 0 && cleared.size === 0)} onClick={() => void run(save)}>{label}</button>}>
      <div className="flex flex-col gap-4">
        <p className="muted text-sm">Enter the balance your bank shows. Anything still different is recorded as a balance adjustment, which never counts as income or spending.</p>
        <MoneyField label={liability ? 'Amount owed per your statement' : 'Balance per your bank'} value={amount} onChange={(v) => { setAmount(v); setError(''); }} currency={cur} error={error} autoFocus />
        <Field label="As of" htmlFor="adj-date"><input id="adj-date" type="date" className="input" value={date} min={acc.openingDate} onChange={(e) => setDate(e.target.value)} /></Field>

        {preview.pending.length > 0 && (
          <fieldset className="rounded-2xl border border-line p-3">
            <legend className="px-1 text-[13px] font-semibold">Pending entries</legend>
            <p className="muted mb-1 text-[13px]">Pending entries aren’t in the balance below. If your bank has already posted one, tick it so it counts now and isn’t counted twice later.</p>
            <ul className="divide-y divide-line">
              {preview.pending.map((p) => (
                <li key={p.entry.id}>
                  <label className="flex min-h-12 items-center justify-between gap-3 py-1">
                    <span className="min-w-0"><span className="block truncate text-[15px]">{p.entry.description || p.entry.merchant || p.entry.payer || 'Pending entry'}</span><span className="muted block text-[13px]">{fmt.date(p.entry.date)}</span></span>
                    <span className="flex items-center gap-3"><span className="tnum">{shown(p.amountMinor)}</span><input type="checkbox" checked={cleared.has(p.entry.id)} onChange={() => toggle(p.entry.id)} aria-label={`Already cleared at my bank: ${p.entry.description || p.entry.merchant || p.entry.payer || 'pending entry'}`} /></span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}

        <dl className="tnum rounded-2xl border border-line p-3 text-[15px]" aria-label="Reconcile summary" role="group">
          <div className="row"><dt className="muted">PocketLedger shows</dt><dd>{shown(preview.ledgerMinor)}</dd></div>
          <div className="row"><dt className="muted">Your bank shows</dt><dd>{bankMinor === null ? '—' : shown(bankMinor)}</dd></div>
          <div className="row mt-1 border-t border-line pt-2 font-semibold"><dt>Difference</dt><dd className={bankMinor !== null && diff !== 0 ? 'text-warn' : ''} role="status">{bankMinor === null ? '—' : diff === 0 ? 'None' : `${fmt.money(Math.abs(diff), cur)} will be adjusted`}</dd></div>
        </dl>
        {bankMinor !== null && diff !== 0 && <p className="muted text-[13px]">If that doesn’t look right, a transaction may be missing or have the wrong amount. Cancel and fix it first; adjustments are for differences you can’t explain.</p>}
      </div>
    </Sheet>
  );
}
