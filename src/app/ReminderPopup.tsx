import { useBackDismiss } from './backDismiss';
import { useLayerCount, useModalLayer } from './modalLayer';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BellRing, CreditCard, Landmark, ReceiptText, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useFmt, useLedger } from './ledger';
import { markSeen, readSeen } from './reminderSeen';
import { TONE_WORD, useReminderAction, useReminders, whenText } from './reminderActions';
import { needsAction, unseenReminders, type OpeningReminder } from '@/domain/reminders';
import { todayIn } from '@/domain/dates';

function Icon({ r }: { r: OpeningReminder }) {
  const L = useLedger();
  const C = r.source.kind === 'bill' ? ReceiptText : L.accountsById.get(r.source.accountId)?.accountType === 'credit_card' ? CreditCard : Landmark;
  return <span className="grid size-14 flex-none place-items-center rounded-2xl bg-btn text-btn-ink" aria-hidden><C className="size-6" /></span>;
}

/**
 * The floating alert. Once a day, when the app opens or comes back, the payments that must move today (late, due
 * today, or an estimate to check) float over Home one at a time. Never over an open form, sheet or picker. Closing it
 * changes no record; anything unresolved stays in Notifications. Push alerts are optional, so this is
 * the reminder.
 */
export function ReminderPopup({ blocked = false }: { blocked?: boolean }) {
  const L = useLedger();
  const fmt = useFmt();
  const reduce = useReducedMotion() || L.settings.reducedMotion === 'reduce';
  const all = useReminders();
  const urgent = useMemo(() => all.filter(needsAction), [all]);
  const [items, setItems] = useState<OpeningReminder[]>([]);
  const [index, setIndex] = useState(0);
  const [foregroundDay, setForegroundDay] = useState(() => document.hidden ? null : L.today);
  const layers = useLayerCount();
  const decidedDay = useRef<string | null>(null);
  const act = useReminderAction();
  // Listen from the first draw: an event missed between the draw and a later effect would lose the reminder.
  useLayoutEffect(() => {
    const update = () => setForegroundDay(document.hidden ? null : todayIn(L.settings.timeZone));
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pageshow', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
    };
  }, [L.settings.timeZone]);
  useEffect(() => {
    // Defer until any entry, picker or confirmation has finished.
    if (foregroundDay !== L.today || blocked || decidedDay.current === L.today || layers > (items.length ? 1 : 0)) return;
    decidedDay.current = L.today;
    setIndex(0);
    setItems(unseenReminders(urgent, readSeen(), L.today));
  }, [urgent, L.today, blocked, foregroundDay, layers, items.length]);
  const panel = useRef<HTMLDivElement>(null);
  const open = items.length > 0;
  const close = () => {
    if (decidedDay.current) markSeen(decidedDay.current, items.map((i) => i.id));
    setItems([]);
  };
  useModalLayer(panel, open, close);
  useBackDismiss(open, close);
  const r = items[Math.min(index, items.length - 1)];
  const action = r ? act(r) : null;
  const late = r?.tone === 'overdue';

  return (
    <AnimatePresence>
      {open && r && action && (
        <motion.div data-overlay className="fixed inset-0 z-[80] flex items-start justify-center bg-[var(--scrim)] px-4 pt-[max(16px,env(safe-area-inset-top))] backdrop-blur-md" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.2 }} onClick={close}>
          <motion.div
            ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Payment reminder" aria-describedby="alert-title"
            className="mt-2 w-full max-w-md rounded-[28px] bg-card p-5 text-ink shadow-[0_12px_32px_rgba(33,29,41,.18)]"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: -16 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, y: -16 }}
            transition={reduce ? { duration: 0 } : { type: 'spring', duration: 0.24, bounce: 0 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <p className={`flex items-center gap-2 text-[15px] font-semibold ${late ? 'text-bad' : 'text-warn'}`}>
                <span className={`size-2 rounded-full ${late ? 'bg-bad' : 'bg-warn'}`} aria-hidden />
                {TONE_WORD[r.tone]}{items.length > 1 ? ` · ${index + 1} of ${items.length}` : ''}
              </p>
              <button type="button" aria-label="Close" className="-mr-1 grid size-11 place-items-center rounded-full bg-chip text-ink" onClick={close}><X className="size-5" aria-hidden /></button>
            </div>
            <div className="mt-3 flex items-center gap-3.5">
              <Icon r={r} />
              <div className="min-w-0">
                <h2 id="alert-title" className="truncate text-[22px] font-bold leading-tight tracking-[-.015em]">{r.title}</h2>
                <p className={`text-[15px] ${late ? 'text-bad' : 'muted'}`}>{whenText(r)} · {fmt.date(r.dueDate, 'short')}</p>
              </div>
            </div>
            <div className="mt-4 rounded-[20px] bg-bg p-4">
              <div className="flex items-baseline justify-between gap-3">
                <span className="muted text-[15px]">{r.source.kind === 'bill' ? 'Bill amount' : r.tone === 'review' ? 'Usual minimum' : 'Amount due'}</span>
                <span className="tnum text-[30px] font-extrabold tracking-[-.03em]">{r.amountMinor === null ? '—' : fmt.money(r.amountMinor, r.currency)}</span>
              </div>
              {r.source.kind !== 'bill' && <p className="muted mt-2 border-t border-line pt-2 text-[13px]">{r.estimated ? 'Estimated from the usual minimum. Your statement has the real figure.' : 'Opens a payment you can check before saving.'}</p>}
            </div>
            <button data-initial type="button" className="btn btn-primary mt-4 w-full" onClick={() => { close(); action.run(); }}>{action.label}</button>
            {items.length > 1 && index < items.length - 1 && (
              <button type="button" className="btn mt-2 w-full" onClick={() => setIndex((i) => i + 1)}>Next reminder</button>
            )}
            <p className="muted mt-3 flex items-start gap-2 text-[13px]"><BellRing className="mt-0.5 size-4 flex-none" aria-hidden />Closing keeps it in Notifications until it’s paid or confirmed.</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
