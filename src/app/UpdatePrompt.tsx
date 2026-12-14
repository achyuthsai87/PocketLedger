import { RefreshCw } from 'lucide-react';
import { useUpdates } from './updates';

/** Banner shown when a new version is ready. Settings → App updates has the same Update button. */
export function UpdatePrompt() {
  const u = useUpdates();
  if (!u.ready || u.dismissed) return null;
  return (
    <div role="status" className="fixed inset-x-4 top-[calc(env(safe-area-inset-top)+12px)] z-[70] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-btn px-4 py-3 text-btn-ink shadow-xl">
      <RefreshCw className="size-5 flex-none" aria-hidden />
      <span className="flex-1 text-[15px]">A new version of PocketLedger is ready.</span>
      <button type="button" className="min-h-9 rounded-lg bg-white/20 px-3 font-semibold" disabled={u.applying} onClick={() => void u.apply()}>{u.applying ? 'Updating…' : 'Update'}</button>
      {!u.applying && <button type="button" className="min-h-9 rounded-lg px-2" onClick={u.dismiss} aria-label="Later">Later</button>}
    </div>
  );
}
