import { useAction } from '@/app/useAction';
import { useDirty } from '@/app/modalLayer';
import { useRef, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Field, Segmented, Sheet } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import { deleteBudget, saveBudget } from '@/data/plans';
import { budgetAmountFor, budgetPeriod } from '@/domain/budgets';
import { parseMoneyInput, parseMoneyMessage, SUPPORTED_CURRENCIES, toInputString } from '@/domain/money';
import { ValidationError } from '@/domain/validation';

export function BudgetSheet({ id, onClose }: { id?: string; onClose: () => void }) {
  const L = useLedger();
  const { toast, confirm } = useUI();
  const existing = id ? L.plans.budgets.find((b) => b.id === id) : undefined;
  const cur0 = existing?.currencyCode ?? L.base;
  const now0 = existing ? budgetAmountFor(existing, budgetPeriod(existing, L.today, L.prefs)) : null;
  const [f, setF] = useState({
    categoryId: existing ? existing.categoryId ?? '' : '',
    currency: cur0,
    period: (existing?.period ?? 'monthly') as 'monthly' | 'custom',
    amount: now0 !== null ? toInputString(now0, cur0) : existing ? toInputString(existing.amounts[existing.amounts.length - 1]!.amountMinor, cur0) : '',
    startDate: existing?.startDate ?? L.today,
    endDate: existing?.endDate ?? '',
    notes: existing?.notes ?? '',
  });
  const deletion = useAction();
  const dirty = useDirty(f);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const cats = L.state.categories.filter((c) => c.type === 'expense' && (!c.isArchived || c.id === f.categoryId)).sort((a, b) => a.sortOrder - b.sortOrder);

  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const r = parseMoneyInput(f.amount, f.currency, L.settings.locale);
      if (!r.ok) throw new ValidationError({ amountMinor: parseMoneyMessage(r.error, f.currency) });
      await saveBudget(getDb(), {
        categoryId: f.categoryId || null, currencyCode: f.currency, period: f.period, amountMinor: r.minor,
        startDate: f.period === 'custom' ? f.startDate : null, endDate: f.period === 'custom' ? f.endDate || null : null, notes: f.notes,
      }, { id, today: L.today, prefs: L.prefs });
      toast(existing ? 'Budget updated' : 'Budget added');
      onClose();
    } catch (e) {
      if (e instanceof ValidationError) setErrors(e.fields);
      else toast('Couldn’t save the budget. Nothing was changed.', { tone: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function remove() {
    if (!existing) return;
    const ok = await confirm({ title: 'Delete this budget?', message: 'Your transactions aren’t affected. Only the limit and its history are removed.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    await deleteBudget(getDb(), existing.id);
    toast('Budget deleted');
    onClose();
  }

  return (
    <Sheet open dirty={dirty} busy={busy || deletion.busy} onClose={onClose} title={existing ? 'Edit budget' : 'New budget'}
      footer={<div className="flex gap-2">
        {existing && <button type="button" className="btn btn-danger" disabled={busy || deletion.busy} onClick={() => void deletion.run(remove)}>Delete</button>}
        <button type="button" className="btn btn-primary flex-1" onClick={save} disabled={busy || deletion.busy}>Save</button>
      </div>}>
      <div className="space-y-4">
        <Field label="Applies to" htmlFor="b-cat" error={errors.categoryId} hint={existing ? 'The category can’t change. Make a new budget instead.' : undefined}>
          <select id="b-cat" className="input" value={f.categoryId} disabled={!!existing} onChange={(e) => set('categoryId', e.target.value)}>
            <option value="">All spending</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <MoneyField label={f.period === 'monthly' ? 'Monthly limit' : 'Limit'} value={f.amount} onChange={(v) => set('amount', v)} currency={f.currency} error={errors.amountMinor}
          hint={existing && f.period === 'monthly' ? 'A new amount applies from this month on. Earlier months keep theirs.' : undefined} autoFocus />
        {!existing && (
          <>
            {(!L.settings.tracking || L.settings.tracking.mode === 'together') && (<Field label="Currency" htmlFor="b-cur" error={errors.currencyCode}>
              <select id="b-cur" className="input" value={f.currency} onChange={(e) => set('currency', e.target.value)}>
                {(L.settings.tracking?.currencies ?? SUPPORTED_CURRENCIES).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>)}
            <Segmented label="Budget period" value={f.period} onChange={(v) => set('period', v)} options={[{ value: 'monthly', label: 'Every month' }, { value: 'custom', label: 'Custom dates' }]} />
          </>
        )}
        {f.period === 'custom' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="First day" htmlFor="b-start" error={errors.startDate}><input id="b-start" type="date" className="input" value={f.startDate} disabled={!!existing} onChange={(e) => set('startDate', e.target.value)} /></Field>
            <Field label="Last day" htmlFor="b-end" error={errors.endDate}><input id="b-end" type="date" className="input" value={f.endDate} disabled={!!existing} onChange={(e) => set('endDate', e.target.value)} /></Field>
          </div>
        )}
        <Field label="Notes (optional)" htmlFor="b-notes" error={errors.notes}><input id="b-notes" className="input" value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      </div>
    </Sheet>
  );
}
