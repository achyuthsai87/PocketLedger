import { useState } from 'react';
import { useLedger } from '@/app/ledger';
import { useAction } from '@/app/useAction';
import { getDb } from '@/data/db';
import { updateSettings } from '@/data/repo';
import { SUPPORTED_CURRENCIES } from '@/domain/money';
import { validTracking } from '@/domain/tracking';
import type { CurrencyTracking } from '@/domain/types';

const modes = [
  ['single', 'One currency', 'Keep one set of accounts.'],
  ['separate', 'Separate', 'Switch spending and budgets by currency.'],
  ['together', 'Together', 'See one activity list with separate totals.'],
] as const;

export function CurrencySetup({ initial, onStart, disabled }: {
  initial?: CurrencyTracking;
  onStart?: (value: CurrencyTracking) => void;
  disabled?: boolean;
}) {
  const [mode, setMode] = useState(initial?.mode);
  const [active, setActive] = useState(initial?.active ?? '');
  const [extra, setExtra] = useState(initial?.currencies.filter(c => c !== initial.active) ?? []);
  const save = useAction();
  const currencies = mode === 'single' ? [active] : [active, ...extra];
  const choice = mode && { mode, active, currencies };
  const multi = mode && mode !== 'single';
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" disabled={disabled || save.busy}>
      <legend className="mb-3 font-semibold">How do you track money?</legend>
      <div className="divide-y divide-line rounded-[20px] bg-card px-4">
        {modes.map(([key, name, hint]) => (
          <label key={key} className="flex cursor-pointer items-center gap-3 py-3">
            <input type="radio" className="size-5 shrink-0 accent-accent" name="tracking" value={key} checked={key === mode} onChange={() => setMode(key)} />
            <span><span className="block font-medium">{name}</span><span className="muted block text-[13px]">{hint}</span></span>
          </label>
        ))}
      </div>
      {mode && <label><span className="label">{multi ? 'First currency' : 'Currency'}</span>
        <select aria-label={multi ? 'First currency' : 'Currency'} className="input" value={active} onChange={e => {
          const value = e.target.value;
          if (extra.includes(value)) setExtra(extra.map(c => c === value ? active : c));
          setActive(value);
        }}>
          <option value="" disabled>Choose a currency</option>
          {SUPPORTED_CURRENCIES.map(c => <option key={c}>{c}</option>)}
        </select>
      </label>}
      {multi && active && <>
        {extra.length > 0 && <div className="flex flex-wrap gap-2">
          {extra.map(c => <button type="button" className="chip" key={c} aria-label={'Remove ' + c} onClick={() => setExtra(extra.filter(x => x !== c))}>{c} ×</button>)}
        </div>}
        <label><span className="label">Other currencies</span>
          <select aria-label="Other currencies" className="input" value="" onChange={e => setExtra([...extra, e.target.value])}>
            <option value="" disabled>{extra.length ? 'Add another (optional)' : 'Choose at least one more'}</option>
            {SUPPORTED_CURRENCIES.filter(c => !currencies.includes(c)).map(c => <option key={c}>{c}</option>)}
          </select>
        </label>
        <p className="muted text-sm">Safe to spend stays separate. No currency conversion.</p>
      </>}
      {!onStart && <p className="muted text-sm">This device only. Unselected accounts and reminders are hidden. Your records are kept.</p>}
      <button type="button" className="btn btn-primary w-full" disabled={!validTracking(choice)} onClick={() => {
        if (!validTracking(choice)) return;
        if (onStart) onStart(choice);
        else void save.run(() => updateSettings(getDb(), { tracking: choice }), 'Currency preferences saved');
      }}>{onStart ? 'Add my first account' : 'Save currencies'}</button>
    </fieldset>
  );
}

export function CurrencySwitch() {
  const { settings: { tracking } } = useLedger();
  const save = useAction();
  if (!tracking || tracking.mode === 'single') return null;
  return (
    <select aria-label="Active currency" className="min-h-11 rounded-full bg-card px-2 text-base font-medium"
      disabled={save.busy} value={tracking.active} onChange={e => {
        const active = e.target.value;
        void save.run(() => updateSettings(getDb(), { tracking: { ...tracking, active } }));
      }}>
      {tracking.currencies.map(c => <option key={c}>{c}</option>)}
    </select>
  );
}
