import { needsReview } from '@/features/accounts/statementReview';
import { minuteOf } from '@/domain/alertProtocol';
import { PushControls, useDailyPreferences } from "@/app/PushControls";
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Bell, CreditCard, Landmark, Lock, ReceiptText } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { markSeen, useSeen } from '@/app/reminderSeen';
import { useReminderAction, useReminders, whenText } from '@/app/reminderActions';
import { Card, EmptyState, IconTile, Page, SectionTitle } from '@/components/ui';
import { needsAction, type OpeningReminder } from '@/domain/reminders';

import { rememberView } from '@/app/sessionState';
import { savingsAlerts } from '@/domain/savingsAlerts';
import { morningAlert } from '@/domain/morningAlert';
import { useSafeToSpend } from '@/app/useSafeToSpend';
import { NIGHTLY_TIMES } from '@/domain/pushSchedule';

// These are due reminders, independent of whether iOS presented a banner.
function useDailyChecks() {
  const L = useLedger();
  const safe = useSafeToSpend();
  const { morning, nightly } = useDailyPreferences();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 30000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  return useMemo(() => {
    const checks: { id: string; title: string; to: string }[] = [];
    const zone = L.settings.timeZone;
    const [hour, minute] = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
    }).format(now).split(':').map(Number);
    const minutes = hour! * 60 + minute!;
    if (morning && minutes >= minuteOf('SAFE_TO_SPEND')) checks.push({ id: 'daily-safe', title: morningAlert(safe, L.settings.locale), to: '/' });
    if (minutes >= minuteOf('SAVINGS_CONTRIBUTION')) {
      for (const item of savingsAlerts(L.plans, L.today, L.settings.locale)) checks.push({ ...item, to: '/budget' });
    }
    const slot = NIGHTLY_TIMES.filter(([h, m]) => h * 60 + m <= minutes).length;
    if (nightly && slot) {
      checks.push({ id: 'daily-entry-' + slot, title: 'Review today’s transactions and add anything you missed.', to: '/transactions' });
    }
    const due = L.state.accounts.filter(a => needsReview(a,L.today,L.settings.timeZone));
    if (due.length) checks.push({id: 'statement-' + L.today.slice(0,7), title: 'Review statements for ' + due.map(a => a.name).join(', '), to: '/accounts/verify'});
    return checks;
  }, [L.state.accounts, morning, nightly, safe, L.plans, L.today, L.settings.locale, L.settings.timeZone, now]);
}

function ReminderIcon({ r }: { r: OpeningReminder }) {
  const L = useLedger();
  const C = r.source.kind === 'bill' ? ReceiptText : L.accountsById.get(r.source.accountId)?.accountType === 'credit_card' ? CreditCard : Landmark;
  return <IconTile tone={r.tone === 'overdue' ? 'bad' : r.tone === 'soon' ? 'accent' : 'warn'}><C className="size-5" aria-hidden /></IconTile>;
}

function ActionCard({ r }: { r: OpeningReminder }) {
  const fmt = useFmt();
  const action = useReminderAction()(r);
  return (
    <div className="card">
      <div className="flex items-start gap-3.5">
        <ReminderIcon r={r} />
        <div className="min-w-0 flex-1">
          <p className="[font:var(--type-row)]">{r.title}</p>
          <p className={`text-[15px] ${r.tone === 'overdue' ? 'text-bad' : 'text-warn'}`}>{whenText(r)} · {fmt.date(r.dueDate, 'short')}</p>
        </div>
        <span className={`tnum whitespace-nowrap [font:var(--type-row)] ${r.tone === 'overdue' ? 'text-bad' : ''}`}>{r.amountMinor === null ? '—' : fmt.money(r.amountMinor, r.currency)}</span>
      </div>
      <button type="button" className="btn btn-primary mt-4 w-full" onClick={action.run}>{action.label}</button>
    </div>
  );
}

/**
 * Notifications, opened from the bell. Payments that must move stay here until they are recorded or confirmed;
 * heads-up reminders fade once read or past. Built from the ledger each time, so nothing here can drift from it.
 */
export function Notifications() {
  const L = useLedger();
  const fmt = useFmt();
  const all = useReminders();
  const daily = useDailyChecks();
  const seen = useSeen();
  const urgent = all.filter(needsAction);
  const soon = all.filter((r) => !needsAction(r));
  const read = useMemo(() => new Set(seen?.day === L.today ? seen.ids : []), [seen, L.today]);
  const unread = [...soon, ...daily].filter((r) => !read.has(r.id));
  const sub = [urgent.length ? `${urgent.length} need${urgent.length === 1 ? 's' : ''} action` : null, unread.length ? `${unread.length} unread` : null].filter(Boolean).join(' · ') || 'All clear';
  return (
    <Page title="Notifications" back="/" subtitle={sub}
      action={unread.length ? <button type="button" className="-mr-2 min-h-11 px-2 text-[17px] font-semibold text-accent" onClick={() => markSeen(L.today, unread.map((r) => r.id))}>Mark reminders read</button> : undefined}>
      <PushControls />
      {daily.length > 0 && (
        <>
          <SectionTitle title="Today’s checks" />
          <div className="card py-1">
            {daily.map(item => (
              <Link key={item.id} to={item.to} onClick={() => {
                if (item.to === '/budget') rememberView('budget.tab', 'goals');
                markSeen(L.today, [item.id]);
              }}
                className="flex min-h-[56px] items-center gap-3 border-t border-line py-2 first:border-t-0">
                <span className={`size-2 flex-none rounded-full ${read.has(item.id) ? '' : 'bg-accent'}`} aria-hidden />
                <span className={read.has(item.id) ? 'text-ink2' : 'font-semibold'}>{item.title}</span>
              </Link>
            ))}
          </div>
        </>
      )}
      {!daily.length && !all.length && <Card><EmptyState icon={<Bell className="size-6" aria-hidden />} title="Nothing needs you">Payments and bills show here when they’re due soon, due today or late.</EmptyState></Card>}
      {urgent.length > 0 && (
        <>
          <SectionTitle title="Needs action" aside={<span className="inline-flex items-center gap-1"><Lock className="size-3.5" aria-hidden />Stays until resolved</span>} />
          {urgent.map((r) => <ActionCard key={r.id} r={r} />)}
        </>
      )}
      {soon.length > 0 && (
        <>
          <SectionTitle title="Reminders" aside="Fade once read or past" />
          <div className="card py-1">
            {soon.map((r) => {
              const isRead = read.has(r.id);
              return (
                <Link key={r.id} to={r.source.kind === 'bill' ? '/recurring' : `/accounts/${r.source.accountId}`} onClick={() => markSeen(L.today, [r.id])}
                  className="flex min-h-[64px] items-center gap-3 border-t border-line py-2.5 first:border-t-0">
                  <span className={`size-2 flex-none rounded-full ${isRead ? '' : 'bg-accent'}`} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate ${isRead ? 'text-[17px] text-ink2' : '[font:var(--type-row)]'}`}>{r.title}</span>
                    <span className="muted block truncate text-[13px]">{whenText(r)} · {fmt.date(r.dueDate, 'short')}{isRead ? ' · read' : <span className="sr-only"> · unread</span>}</span>
                  </span>
                  <span className={`tnum whitespace-nowrap text-[17px] ${isRead ? 'text-ink2' : 'font-semibold'}`}>{r.amountMinor === null ? '—' : fmt.money(r.amountMinor, r.currency)}</span>
                </Link>
              );
            })}
          </div>
        </>
      )}
      <p className="muted px-1 text-[13px]">The bell counts what needs action plus unread reminders. Reminders are checked whenever you open the app. Recording or confirming a payment is always your choice: nothing here saves anything.</p>
    </Page>
  );
}

/** The bell beside the avatar. Red when money must move, violet for unread reminders, plain when all is clear. */
export function NotificationBell({ size = 48 }: { size?: number }) {
  const L = useLedger();
  const all = useReminders();
  const daily = useDailyChecks();
  const seen = useSeen();
  const urgent = all.filter(needsAction).length;
  const unread = [...all.filter(r => !needsAction(r)), ...daily].filter((r) => !(seen?.day === L.today && seen.ids.includes(r.id))).length;
  const count = urgent || unread;
  const label = urgent ? `Notifications: ${urgent} need${urgent === 1 ? 's' : ''} action` : unread ? `Notifications: ${unread} unread` : 'Notifications';
  return (
    <Link to="/notifications" aria-label={label} className="bg-card relative grid flex-none place-items-center rounded-full text-ink active:scale-95" style={{ width: size, height: size }}>
      <Bell className="size-[22px]" aria-hidden />
      {count > 0 && <span className={`absolute -right-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full px-1 text-[12px] font-bold text-btn-ink ${urgent ? 'bg-bad' : 'bg-accent'}`} aria-hidden>{count}</span>}
    </Link>
  );
}

