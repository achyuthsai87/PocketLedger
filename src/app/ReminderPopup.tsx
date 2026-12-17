import { useBackDismiss } from './backDismiss';
import { useLayerCount, useModalLayer } from './modalLayer';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BellRing } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useFmt, useLedger } from './ledger';
import { openingReminders, unseenReminders, type OpeningReminder, type ReminderTone } from '@/domain/reminders';
import { todayIn, type ISODate } from '@/domain/dates';

const KEY = 'pl-reminders-seen';

type Seen = { day: ISODate; ids: string[] } | null;

function readSeen(): Seen {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Seen;
    return v && typeof v.day === 'string' && Array.isArray(v.ids) ? v : null;
  } catch { return null; }
}
function writeSeen(day: ISODate, ids: string[]) {
  const seen = readSeen();
  const previous = seen?.day === day ? seen.ids : [];
  try { localStorage.setItem(KEY, JSON.stringify({ day, ids: [...new Set([...previous, ...ids])] })); } catch { /* the pop-up just shows again next time */ }
}

const WORD: Record<ReminderTone, string> = { overdue: 'Overdue', today: 'Due today', soon: 'Due soon', review: 'Check payment' };
const TONE: Record<ReminderTone, string> = { overdue: 'text-bad', today: 'text-warn', soon: 'muted', review: 'text-warn' };

/**
 * Shown when the app opens, only for payments and bills that are late, due today or due soon, and only
 * for ones not already closed today. The app can't notify while it is closed, so this is the reminder.
 * Closing it never changes any record.
 */
export function ReminderPopup({ blocked = false }: { blocked?: boolean }) {
  const L = useLedger();
  const fmt = useFmt();
  const reduce = useReducedMotion() || L.settings.reducedMotion === 'reduce';
  const all = useMemo(() => openingReminders({ state: L.state, recurring: L.recurring, today: L.today, leadDays: L.settings.reminderLeadDays }), [L.state, L.recurring, L.today, L.settings.reminderLeadDays]);
  const [items, setItems] = useState<OpeningReminder[]>([]);
  const [foregroundDay, setForegroundDay] = useState(() => document.hidden ? null : L.today);
  const layers = useLayerCount();
  const decidedDay = useRef<string | null>(null);
  useEffect(() => {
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
    setItems(unseenReminders(all, readSeen(), L.today));
  }, [all, L.today, blocked, foregroundDay, layers, items.length]);
  const panel = useRef<HTMLDivElement>(null);
  const open = !!items && items.length > 0;
  const close = () => {
    if (decidedDay.current) writeSeen(decidedDay.current, items.map((i) => i.id));
    setItems([]);
  };
  useModalLayer(panel, open, close);
  useBackDismiss(open, close);

  return (
    <AnimatePresence>
      {open && items && (
        <motion.div data-overlay className="fixed inset-0 z-[80] grid place-items-center bg-black/30 p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.15 }} onClick={close}>
          <motion.div
            ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="reminder-title"
            className="max-h-[80dvh] w-full max-w-md overflow-y-auto rounded-[20px] border border-line bg-card p-4 text-ink shadow-[0_6px_24px_rgba(0,0,0,0.08)]"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, y: 12 }} transition={{ duration: reduce ? 0 : 0.2 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <span className="grid size-10 flex-none place-items-center rounded-full bg-chip" aria-hidden><BellRing className="size-5" /></span>
              <h2 id="reminder-title" className="text-[18px] font-semibold leading-tight">{items.length === 1 ? 'A payment needs a look' : `${items.length} payments need a look`}</h2>
            </div>
            <ul className="mt-3 divide-y divide-line">
              {items.map((r) => (
                <li key={r.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-medium">{r.title}</p>
                    <p className={`text-[13px] ${TONE[r.tone]}`}>
                      {WORD[r.tone]}{r.tone === 'soon' ? ` in ${r.daysUntil} ${r.daysUntil === 1 ? 'day' : 'days'}` : r.tone === 'overdue' ? ` by ${-r.daysUntil} ${-r.daysUntil === 1 ? 'day' : 'days'}` : ''} · {fmt.date(r.dueDate)}{r.tone === 'review' ? ' · estimated date passed. Check your statement.' : r.estimated ? ' · estimated from the usual due day' : ''}
                    </p>
                  </div>
                  <span className="tnum flex-none text-[15px] font-semibold">{r.amountMinor === null ? '—' : fmt.money(r.amountMinor, r.currency)}</span>
                </li>
              ))}
            </ul>
            <p className="muted mt-2 text-[12px]">Paying or confirming happens in Recurring and your card accounts. Closing this doesn’t change anything.</p>
            <button data-initial type="button" className="btn btn-primary mt-3 w-full" onClick={close}>Got it</button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
