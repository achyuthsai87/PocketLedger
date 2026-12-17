import { useAction } from '@/app/useAction';
import { useState } from 'react';
import { Link } from 'react-router';
import { FlaskConical, Landmark, ShieldCheck, Upload } from 'lucide-react';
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
    <main className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-6 px-5 py-10">
      <div>
        <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-btn text-btn-ink"><Landmark className="size-7" aria-hidden /></div>
        <h1 className="page-title">Welcome to PocketLedger</h1>
        <p className="muted mt-2 text-[15px]">Track what you own, owe, earn, spend and save, with balances calculated exactly from what you record.</p>
      </div>
      <div className="flex gap-3 rounded-2xl border border-line bg-card p-4 text-sm">
        <ShieldCheck className="mt-0.5 size-5 flex-none text-good" aria-hidden />
        <p>No sign-up. Your data is saved in this browser on this device. It goes nowhere unless you connect your own Google Sheet for sync and backups.</p>
      </div>
      <Field label="Main currency" htmlFor="ob-cur" hint="You can add accounts in other currencies later.">
        <select id="ob-cur" className="input" value={L.settings.baseCurrency} disabled={busy || currency.busy} onChange={(e) => {
          const baseCurrency = e.currentTarget.value;
          void currency.run(() => repo.updateSettings(getDb(), { baseCurrency }));
        }}>
          {SUPPORTED_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      <div className="flex flex-col gap-2">
        <button type="button" className="btn btn-primary min-h-12" disabled={busy || currency.busy} onClick={() => openSheet({ kind: 'account' })}>Add my first account</button>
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
        <Link to="/backup" className="btn btn-ghost min-h-12"><Upload className="size-4" aria-hidden />Restore a backup or connect your Google Sheet</Link>
      </div>
    </main>
  );
}
