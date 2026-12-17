import { useAction } from '@/app/useAction';
import { useDirty } from '@/app/modalLayer';
import { useRef, useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Field, Sheet, Switch } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import * as holdingsData from '@/data/holdings';
import { ASSET_CLASS_LABEL, parseUnits, unitsText } from '@/domain/holdings';
import { FREQUENCY_LABEL } from '@/domain/recurring';
import { ASSET_CLASSES, type AssetClass, type PaymentFrequency } from '@/domain/types';
import { parseMoneyInput, parseMoneyMessage, toInputString } from '@/domain/money';
import { ValidationError } from '@/domain/validation';

export function HoldingSheet({ accountId, id, onClose }: { accountId: string; id?: string; onClose: () => void }) {
  const L = useLedger();
  const fmt = useFmt();
  const { toast, confirm } = useUI();
  const acc = L.accountsById.get(accountId);
  const existing = id ? L.holdings.find((h) => h.id === id) : undefined;
  const cur = acc?.currencyCode ?? L.base;
  const [f, setF] = useState({
    name: existing?.name ?? '',
    symbol: existing?.symbol ?? '',
    units: existing ? unitsText(existing.unitsMicro) : '',
    cost: existing ? toInputString(existing.costMinor, cur) : '',
    value: existing ? toInputString(existing.valueMinor, cur) : '',
    valueDate: existing?.valueDate ?? L.today,
    notes: existing?.notes ?? '',
    assetClass: (existing?.assetClass ?? '') as AssetClass | '',
    sipOn: !!existing?.sip,
    sipAmount: existing?.sip ? toInputString(existing.sip.amountMinor, cur) : '',
    sipFrequency: (existing?.sip?.frequency ?? 'monthly') as PaymentFrequency,
    sipStart: existing?.sip?.startDate ?? L.today,
    sipEnd: existing?.sip?.endDate ?? '',
  });
  const deletion = useAction();
  const dirty = useDirty(f);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  if (!acc) return null;

  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    const e: Record<string, string> = {};
    const money = (k: string, text: string) => {
      const r = parseMoneyInput(text, cur, L.settings.locale);
      if (!r.ok) { e[k] = parseMoneyMessage(r.error, cur); return 0; }
      return r.minor;
    };
    const u = parseUnits(f.units);
    if (!u.ok) e.units = u.error;
    const input = {
      accountId, name: f.name, symbol: f.symbol, unitsMicro: u.ok ? u.micro : 0,
      costMinor: money('cost', f.cost), valueMinor: money('value', f.value), valueDate: f.valueDate, notes: f.notes,
      assetClass: f.assetClass || null,
      sip: f.sipOn ? { amountMinor: money('sipAmount', f.sipAmount), frequency: f.sipFrequency, startDate: f.sipStart, endDate: f.sipEnd || null } : null,
    };
    try {
      if (Object.keys(e).length) throw new ValidationError({});
      await holdingsData.saveHolding(getDb(), input, { id: existing?.id, today: L.today });
      toast(existing ? 'Holding updated' : 'Holding added');
      onClose();
    } catch (err) {
      if (err instanceof ValidationError) setErrors({ ...err.fields, ...e });
      else setErrors({ form: 'Couldn’t save the holding.' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const remove = async () => {
    if (!existing || !(await confirm({ title: `Delete ${existing.name}?`, message: 'This only removes the note about what you hold. The account’s balance and entries are not changed.', confirmLabel: 'Delete', danger: true }))) return;
    await holdingsData.deleteHolding(getDb(), existing.id);
    toast('Holding deleted');
    onClose();
  };

  return (
    <Sheet open dirty={dirty} busy={busy || deletion.busy} onClose={onClose} title={existing ? 'Edit holding' : `New holding · ${acc.name}`}
      footer={<div className="flex gap-2">{existing && <button type="button" className="btn btn-danger" disabled={busy || deletion.busy} onClick={() => void deletion.run(remove)}>Delete</button>}<button type="button" className="btn btn-primary flex-1" disabled={busy || deletion.busy} onClick={() => void save()}>{busy ? 'Saving…' : existing ? 'Save holding' : 'Add holding'}</button></div>}>
      <form className="flex flex-col gap-4" onSubmit={(ev) => { ev.preventDefault(); void save(); }} noValidate>
        <p className="muted text-sm">Record what you hold, what you paid and what it’s worth. Update the value whenever you check it; the date shows how recent it is.</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="h-name" error={errors.name}><input id="h-name" data-autofocus className="input" value={f.name} maxLength={80} autoComplete="off" onChange={(ev) => set('name', ev.target.value)} /></Field>
          <Field label="Symbol (optional)" htmlFor="h-sym" error={errors.symbol}><input id="h-sym" className="input" value={f.symbol} maxLength={20} autoComplete="off" autoCapitalize="characters" onChange={(ev) => set('symbol', ev.target.value)} /></Field>
          <Field label="Units held" htmlFor="h-units" error={errors.units}><input id="h-units" className="input" inputMode="decimal" value={f.units} autoComplete="off" onChange={(ev) => set('units', ev.target.value)} /></Field>
          <Field label="Value as of" htmlFor="h-date" error={errors.valueDate}><input id="h-date" type="date" className="input" value={f.valueDate} max={L.today} onChange={(ev) => set('valueDate', ev.target.value)} /></Field>
          <MoneyField label="Total paid (cost)" value={f.cost} onChange={(v) => set('cost', v)} currency={cur} error={errors.cost} hint="All you paid for these units, fees included." />
          <MoneyField label="Worth now" value={f.value} onChange={(v) => set('value', v)} currency={cur} error={errors.value} hint={existing ? `Was ${fmt.money(existing.valueMinor, cur)} on ${fmt.date(existing.valueDate)}.` : undefined} />
        </div>
        <Field label="Type (optional)" htmlFor="h-class" error={errors.assetClass} hint="Lets you see how your holdings are spread.">
          <select id="h-class" className="input" value={f.assetClass} onChange={(ev) => set('assetClass', ev.target.value as AssetClass | '')}>
            <option value="">Not set</option>
            {ASSET_CLASSES.map((c) => <option key={c} value={c}>{ASSET_CLASS_LABEL[c]}</option>)}
          </select>
        </Field>
        <Switch checked={f.sipOn} onChange={(v) => set('sipOn', v)} label="Regular investment (SIP)" hint="A plan you note here. It doesn’t move any money by itself." />
        {f.sipOn && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <MoneyField label="Each instalment" value={f.sipAmount} onChange={(v) => set('sipAmount', v)} currency={cur} error={errors.sipAmount} />
            <Field label="Repeats" htmlFor="h-sipfreq" error={errors.sipFrequency}>
              <select id="h-sipfreq" className="input" value={f.sipFrequency} onChange={(ev) => set('sipFrequency', ev.target.value as PaymentFrequency)}>
                {(Object.keys(FREQUENCY_LABEL) as PaymentFrequency[]).map((k) => <option key={k} value={k}>{FREQUENCY_LABEL[k]}</option>)}
              </select>
            </Field>
            <Field label="First instalment" htmlFor="h-sipstart" error={errors.sipStart}><input id="h-sipstart" type="date" className="input" value={f.sipStart} onChange={(ev) => set('sipStart', ev.target.value)} /></Field>
            <Field label="Ends (optional)" htmlFor="h-sipend" error={errors.sipEnd}><input id="h-sipend" type="date" className="input" value={f.sipEnd} onChange={(ev) => set('sipEnd', ev.target.value)} /></Field>
          </div>
        )}
        <Field label="Notes (optional)" htmlFor="h-notes" error={errors.notes}><input id="h-notes" className="input" value={f.notes} maxLength={500} onChange={(ev) => set('notes', ev.target.value)} /></Field>
        {errors.form && <p role="alert" className="text-sm text-bad">{errors.form}</p>}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Sheet>
  );
}
