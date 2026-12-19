import { useLayerCount } from './modalLayer';
import { ArrowUpCircle } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useLedger } from './ledger';
import { useUpdates } from './updates';

/**
 * Card shown when a new version is ready: the same light surface, border and soft shadow as the
 * app's other cards, so it reads as part of the app. Settings → App updates has the same button.
 */
export function UpdatePrompt() {
  const u = useUpdates();
  const { settings } = useLedger();
  const reduce = useReducedMotion() || settings.reducedMotion === 'reduce';
  if (useLayerCount()) return null;
  const show = u.ready && !u.dismissed;
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          role="status"
          className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+8px)] z-[70] mx-auto max-w-md rounded-[20px] border border-line bg-card p-3.5 text-ink shadow-[0_6px_24px_rgba(0,0,0,0.06)]"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: -12 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, y: -12 }} transition={{ duration: reduce ? 0 : 0.2 }}
        >
          <div className="flex items-start gap-3">
            <span className="grid size-10 flex-none place-items-center rounded-full bg-chip" aria-hidden><ArrowUpCircle className="size-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-[17px] font-semibold leading-tight">Update available</p>
              <p className="muted mt-0.5 text-[15px] leading-snug">A new version of PocketLedger is ready.</p>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            {!u.applying && <button type="button" className="btn flex-1" onClick={u.dismiss}>Later</button>}
            <button type="button" className="btn btn-primary flex-1" disabled={u.applying} onClick={() => void u.apply()}>{u.applying ? 'Updating…' : 'Update'}</button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
