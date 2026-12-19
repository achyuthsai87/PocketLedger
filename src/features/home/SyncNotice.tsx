import { useState } from 'react';
import { Link } from 'react-router';
import { AlertCircle, CloudOff } from 'lucide-react';
import { useSyncIfAvailable } from '@/app/sync';

/**
 * What Home says about the connection. Every change is saved on this device first, so being offline is a
 * quiet note, not a warning. A Google Sheet sync that stopped is a warning, because the copy falls behind.
 */
export function SyncNotice() {
  const s = useSyncIfAvailable();
  const [trying, setTrying] = useState(false);
  const [failedAgain, setFailedAgain] = useState(false);
  if (!s?.ready) return null;
  const broken = s.syncStatus === 'failed' || s.syncStatus === 'secret' || s.syncStatus === 'attention' || s.syncStatus === 'conflict';
  if (broken && s.online) {
    const what = s.syncStatus === 'conflict' ? 'A record changed in two places. Choose which version to keep.'
      : s.syncStatus === 'secret' ? 'This device needs your sync secret again.'
      : s.syncStatus === 'attention' ? 'Sync is on hold until you check the restored data.'
      : 'The last sync didn’t finish.';
    const canRetry = s.syncStatus === 'failed';
    return (
      <section role="status" className="rounded-[22px] bg-warn-t px-4 py-3.5 text-warn">
        <p className="flex gap-2 text-[15px] font-semibold"><AlertCircle className="mt-0.5 size-[18px] flex-none" aria-hidden />Google Sheet copy isn’t up to date</p>
        <p className="mt-1 pl-[26px] text-[15px]">{what} Everything you record is still saved on this device{s.pending ? `; ${s.pending} ${s.pending === 1 ? 'change' : 'changes'} will be sent` : ''}.</p>
        {failedAgain && <p className="mt-1 pl-[26px] text-[15px] font-semibold">It didn’t work this time either.</p>}
        <div className="mt-3 flex flex-wrap gap-2 pl-[26px]">
          {canRetry && (
            <button type="button" className="btn min-h-10 !bg-warn !text-white" disabled={trying || s.syncing} onClick={async () => {
              setTrying(true);
              setFailedAgain(false);
              try { await s.syncNow(); } catch { setFailedAgain(true); } finally { setTrying(false); }
            }}>{trying || s.syncing ? 'Trying…' : 'Try again'}</button>
          )}
          <Link to="/backup" className="btn min-h-10 !bg-white/60 !text-warn">{canRetry ? 'What happened' : 'Fix it'}</Link>
        </div>
      </section>
    );
  }
  if (!s.online) {
    const note = s.pending ? `${s.pending} ${s.pending === 1 ? 'change' : 'changes'} will sync later` : s.connection ? 'changes will sync later' : 'everything is saved on this device';
    return (
      <p role="status" className="inline-flex items-center gap-2 self-start rounded-full bg-chip px-3.5 py-2 text-[15px] font-semibold text-ink2">
        <CloudOff className="size-4 flex-none" aria-hidden />Offline · {note}
      </p>
    );
  }
  return null;
}
