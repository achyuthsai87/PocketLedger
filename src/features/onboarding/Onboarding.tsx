import { CurrencySetup } from '@/components/CurrencyTracking';
import { useState } from 'react';
import { Link } from 'react-router';
import { FlaskConical, Landmark, ShieldCheck, Upload } from 'lucide-react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { getDb } from '@/data/db';
import { loadSampleData } from '@/data/sample';

export function Onboarding() {
  const L = useLedger();
  const { openSheet, toast } = useUI();
  const [busy, setBusy] = useState(false);
  return (
    <main className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-[var(--section-gap)] px-5 py-10">
      <div>
        <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-btn text-btn-ink"><Landmark className="size-7" aria-hidden /></div>
        <h1 className="page-title">Welcome to PocketLedger</h1>
        <p className="muted mt-2 text-[15px]">Start with the money you have today.</p>
      </div>
      <CurrencySetup disabled={busy} onStart={setup => openSheet({ kind: 'account', setup })} />
      <div className="flex flex-col gap-2">
        <button type="button" className="btn min-h-12" disabled={busy} onClick={async () => {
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
