import { useAction } from '@/app/useAction';
import { useState } from 'react';
import { Link } from 'react-router';
import { Check, FlaskConical, Landmark, ShieldCheck, Upload } from 'lucide-react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Field } from '@/components/ui';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { loadSampleData } from '@/data/sample';
import { SUPPORTED_CURRENCIES } from '@/domain/money';

export function Onboarding() {
  const L = useLedger();
  const currency = useAction();
  const { openSheet, toast } = useUI();
  const [busy, setBusy] = useState(false);
  return (
    <main className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-[var(--section-gap)] px-5 py-10">
      <div>
        <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-btn text-btn-ink"><Landmark className="size-7" aria-hidden /></div>
        <h1 className="page-title">Welcome to PocketLedger</h1>
        <p className="muted mt-2 text-[15px]">Track what you own, owe, earn, spend and save, with balances calculated exactly from what you record.</p>
      </div>
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h2 className="h2">Get set up</h2>
        <span className="muted text-[14px]">2 steps · about a minute</span>
      </div>
      <ol className="card -mt-[calc(var(--section-gap)-12px)] flex flex-col divide-y divide-line px-4 py-1">
        <li className="flex items-start gap-3.5 py-3.5">
          <span className="mt-0.5 grid size-8 flex-none place-items-center rounded-full bg-good text-white" aria-hidden><Check className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <Field label="Main currency" htmlFor="ob-cur" hint="You can add accounts in other currencies later.">
              <select id="ob-cur" className="input" value={L.settings.baseCurrency} disabled={busy || currency.busy} onChange={(e) => {
                const baseCurrency = e.currentTarget.value;
                void currency.run(() => repo.updateSettings(getDb(), { baseCurrency }));
              }}>
                {SUPPORTED_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
          </div>
        </li>
        <li className="flex items-center gap-3.5 py-3.5">
          <span className="grid size-8 flex-none place-items-center rounded-full border-2 border-accent text-[14px] font-bold text-accent" aria-hidden>2</span>
          <span className="min-w-0 flex-1"><span className="block [font:var(--type-row)]">Add your main account</span><span className="muted block text-[14px]">Its name and today’s balance. Balances then come from what you record.</span></span>
        </li>
      </ol>
      <div className="flex flex-col gap-2">
        <button type="button" className="btn btn-primary min-h-[52px] text-[17px]" disabled={busy || currency.busy} onClick={() => openSheet({ kind: 'account' })}>Add my first account</button>
        <button type="button" className="btn min-h-12" disabled={busy || currency.busy} onClick={async () => {
          setBusy(true);
          try {
            await loadSampleData(getDb(), L.today, L.settings.baseCurrency);
            toast('Sample data loaded — remove it any time from Home');
          } catch (e) {
            toast(e instanceof Error ? e.message : 'Couldn’t load sample data.', { tone: 'error' });
          } finally {
            setBusy(false);
          }
        }}><FlaskConical className="size-4" aria-hidden />{busy ? 'Loading…' : 'Explore with sample data'}</button>
      </div>
      <div className="rounded-[20px] border-2 border-dashed border-chip-line p-4">
        <p className="font-semibold">Optional, any time</p>
        <p className="muted mt-1 text-[14px]">Already use PocketLedger somewhere else? Bring your records here.</p>
        <Link to="/backup" className="btn btn-ghost -ml-2 mt-1 min-h-11 justify-start text-accent"><Upload className="size-4" aria-hidden />Restore a backup or connect your Google Sheet</Link>
      </div>
      <div className="flex gap-3 px-1 text-[13px]">
        <ShieldCheck className="mt-0.5 size-4 flex-none text-good" aria-hidden />
        <p className="muted">No sign-up. Your data is saved in this browser on this device. It goes nowhere unless you connect your own Google Sheet for sync and backups.</p>
      </div>
    </main>
  );
}
