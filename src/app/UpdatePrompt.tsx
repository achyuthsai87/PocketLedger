import { useRegisterSW } from 'virtual:pwa-register/react';
import { RefreshCw } from 'lucide-react';

/**
 * Offline support and updates. A new version waits until you choose to
 * reload, so nothing changes mid-entry; your data is in IndexedDB and is
 * untouched by updates. Registration quietly does nothing where service
 * workers aren't allowed (some embedded previews).
 */
export function UpdatePrompt() {
  const { needRefresh: [needRefresh, setNeedRefresh], updateServiceWorker } = useRegisterSW({
    onRegisterError: () => undefined,
  });
  if (!needRefresh) return null;
  return (
    <div role="status" className="fixed inset-x-4 top-[calc(env(safe-area-inset-top)+12px)] z-[70] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-btn px-4 py-3 text-btn-ink shadow-xl">
      <RefreshCw className="size-5 flex-none" aria-hidden />
      <span className="flex-1 text-[15px]">A new version of PocketLedger is ready.</span>
      <button type="button" className="min-h-9 rounded-lg bg-white/20 px-3 font-semibold" onClick={() => void updateServiceWorker(true)}>Reload</button>
      <button type="button" className="min-h-9 rounded-lg px-2" onClick={() => setNeedRefresh(false)} aria-label="Later">Later</button>
    </div>
  );
}
