import { useUI } from '@/app/ui';
import { SheetOpen } from '@/app/sheetOpen';
import { rememberPositions, savedOffset } from '@/app/sessionState';
import { useContext, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Palette, TrendingUp, BookCheck, CalendarClock, CalendarSync, CreditCard, DatabaseBackup, Info, Landmark, Scale, Settings as Cog, Tags, Trash2, UserRound } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useSync } from '@/app/sync';
import { trace } from '@/app/trace';
import { ListLink, Page, SectionTitle, Sheet, StatusBadge } from '@/components/ui';
import { useLastCopy } from '@/features/backup/status';
import { checkBooks } from '@/domain/journal';
import { dueOccurrences } from '@/domain/recurring';
import { debtAccounts, debtTerms, paymentRequired, upcomingPayments } from '@/domain/debt';
import { financialOverview } from '@/domain/overview';
import { currentPlan } from '@/domain/payoff';
import { nextPayday, readPaySchedule } from '@/domain/payday';
import { upcomingOccurrences } from '@/domain/recurring';

/** Everything that used to be the More tab: money screens, data and safety, preferences. */
function YouContent() {
  const { openSheet } = useUI();
  const L = useLedger();
  const fmt = useFmt();
  const cloud = useSync();
  const newest = useLastCopy();
  const backupDetail = newest ? `${newest.what} ${fmt.date(newest.at.slice(0, 10), 'short')}` : cloud.connection ? 'Not synced yet' : 'Never backed up';
  const open = L.state.accounts.filter((a) => !a.isArchived);
  const cards = open.filter((a) => a.accountType === 'credit_card').length;
  const deleted = L.state.entries.filter((e) => e.deletedAt && e.kind !== 'opening').length;
  const dueCount = useMemo(() => dueOccurrences(L.recurring, L.today).length, [L.recurring, L.today]);
  const booksOk = useMemo(() => checkBooks(L.fullState).ok, [L.fullState]);
  const nextCard = useMemo(() => upcomingPayments(L.state, L.today, L.settings.reminderLeadDays, 60).filter(paymentRequired)
    .find((r) => L.accountsById.get(r.accountId)?.accountType === 'credit_card'), [L.state, L.today, L.settings.reminderLeadDays, L.accountsById]);
  const t = L.totals.get(L.base);
  const name = L.settings.ownerName?.trim();
  const cashMinor = useMemo(() => { const o = financialOverview(L.state, L.base, L.today, L.prefs); return o.checkingMinor + o.cashOnHandMinor; }, [L.state, L.base, L.today, L.prefs]);
  // Bills: what is due now, else how many land before payday, else how many there are.
  const billsDetail = useMemo(() => {
    if (dueCount) return `${dueCount} due`;
    const schedule = readPaySchedule(L.settings.payday);
    const payday = schedule ? nextPayday(schedule, L.today) : null;
    const before = payday ? upcomingOccurrences(L.recurring, L.today, 60).filter((o) => o.date <= payday && o.rule.kind !== 'income').length : 0;
    return before ? `${before} before payday` : L.recurring.length ? String(L.recurring.length) : undefined;
  }, [dueCount, L.settings.payday, L.today, L.recurring]);
  // Payoff: the month every debt is gone, paying the recorded minimums (only when every debt has its terms).
  // The same plan the Debt page shows.
  const debtFree = useMemo(() => currentPlan(debtTerms(debtAccounts(L.state.accounts, L.base), L.balances), L.today)?.debtFreeDate ?? null, [L.state.accounts, L.balances, L.base, L.today]);
  const settingsDetail = `${L.base} · ${L.settings.theme === 'dark' ? 'Dark' : L.settings.theme === 'light' ? 'Light' : 'System'} look`;
  return (
    <div className="flex flex-col gap-[var(--section-gap)]">
      <div className="card flex items-center gap-4">
        <span className="grid size-16 flex-none place-items-center rounded-full bg-[image:var(--avatar)] text-[26px] font-semibold text-white">
          {name ? name.charAt(0).toUpperCase() : <UserRound className="size-7" aria-hidden />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[22px] font-semibold">{name || 'You'}</span>
          <span className="muted block text-[15px]">{L.base} · on this device</span>
        </span>
        <StatusBadge tone={booksOk ? 'good' : 'warn'}>{booksOk ? 'All good' : 'Check books'}</StatusBadge>
      </div>

      <button type="button" className="btn w-full justify-between" onClick={() => openSheet({kind:'quick'})}>
        Quick actions <span className="muted text-sm">Hold ＋ on any tab</span>
      </button>
      <SectionTitle title="Money" />
      <div className="card py-1">
        <ListLink plain to="/accounts" icon={<Landmark className="size-5" aria-hidden />} label="Accounts" detail={open.length ? `${open.length} · ${fmt.money(cashMinor, L.base)}` : undefined} />
        <ListLink plain to="/investments" icon={<TrendingUp className="size-5" aria-hidden />} label="Investments" />
        <ListLink plain to="/cards" icon={<CreditCard className="size-5" aria-hidden />} label="Credit cards"
          detail={nextCard?.amountMinor ? `${fmt.money(nextCard.amountMinor, nextCard.currency)} due ${fmt.date(nextCard.dueDate, 'short')}` : cards ? String(cards) : undefined} />
        <ListLink plain to="/recurring" icon={<CalendarSync className="size-5" aria-hidden />} label="Bills & recurring" detail={billsDetail} />
        <ListLink plain to="/people" icon={<Landmark className="size-5" />} label="People & IOUs"/>
        <ListLink plain to="/tools" icon={<Palette className="size-5" />} label="Shortcuts, rules & rates"/>
        <ListLink plain to="/debt" icon={<Scale className="size-5" aria-hidden />} label="Debt overview" detail={t?.liabilities ? `${fmt.money(t.liabilities, L.base)} owed` : undefined} />
        <ListLink plain to="/planner" icon={<CalendarClock className="size-5" aria-hidden />} label="Payoff planner" detail={debtFree ? `Debt-free ${fmt.date(debtFree, 'monthShort')} ${debtFree.slice(0, 4)}` : undefined} />
      </div>

      <SectionTitle title="Data & safety" />
      <div className="card py-1">
        <ListLink plain to="/backup" icon={<DatabaseBackup className="size-5" aria-hidden />} label="Backup & sync" detail={newest ? <span className="font-semibold text-good">{backupDetail}</span> : backupDetail} />
        <ListLink plain to="/books" icon={<BookCheck className="size-5" aria-hidden />} label="Books check" detail={<span className={`font-semibold ${booksOk ? 'text-good' : 'text-warn'}`}>{booksOk ? 'Accounts match' : 'Needs attention'}</span>} />
        <ListLink plain to="/deleted" icon={<Trash2 className="size-5" aria-hidden />} label="Recently deleted" detail={deleted ? `${deleted} ${deleted === 1 ? 'item' : 'items'}` : undefined} />
      </div>

      <SectionTitle title="Preferences" />
      <div className="card py-1">
        <ListLink plain to="/categories" icon={<Tags className="size-5" aria-hidden />} label="Categories" detail={String(L.state.categories.filter((c) => !c.isArchived).length)} />
        <ListLink plain to="/settings?section=appearance" icon={<Palette className="size-5" aria-hidden />} label="Personalization" />
        <ListLink plain to="/settings" icon={<Cog className="size-5" aria-hidden />} label="Settings" detail={settingsDetail} />
        <ListLink plain to="/about" icon={<Info className="size-5" aria-hidden />} label="Privacy & about" detail={`v${__APP_VERSION__}`} />
      </div>
      <p className="muted px-1 text-[13px]">Your data lives only in this browser on this device.</p>
    </div>
  );
}

/** The You screen at its own address (old More links and direct visits). */
export function More() {
  return <Page title="More"><YouContent /></Page>;
}

/** How far down You was when a screen was opened from it, so Back returns to the same row. */
const YOU_POSITION = 'sheet:you';
function saveYouPosition(body?: HTMLElement | null) {
  if (body?.isConnected) rememberPositions([[YOU_POSITION, Math.max(0, Math.round(body.scrollTop))]]);
}

/** Opened from the avatar on any main tab. Release the history slot first, but keep the panel painted until the destination commits. */
export function YouSheet({ onClose, returning }: { onClose: () => void; returning?: boolean }) {
  const { key } = useLocation();
  const [pushing, setPushing] = useState(false);
  const navigate = useNavigate();
  const list = useRef<HTMLDivElement>(null);
  const open = useContext(SheetOpen);
  useLayoutEffect(() => {
    // SheetHost outlives the exiting panel. Stop pagehide from overwriting its saved position with zero.
    if (!open) return;
    const body = list.current?.parentElement;
    if (!body) return;
    const target = savedOffset(YOU_POSITION);
    body.scrollTop = target;
    // The rows fill in over the first frames (counts, balances): keep placing until there is room, up to ~1 s.
    let frame = 0;
    let tries = 0;
    const place = () => {
      if (body.scrollTop >= target - 1 || tries++ > 60) return;
      body.scrollTop = target;
      frame = requestAnimationFrame(place);
    };
    frame = requestAnimationFrame(place);
    const stop = () => { tries = 99; };
    body.addEventListener('touchstart', stop, { passive: true, once: true });
    body.addEventListener('wheel', stop, { passive: true, once: true });
    const save = () => saveYouPosition(body);
    const onHide = () => { if (document.hidden) save(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', save);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
      body.removeEventListener('touchstart', stop);
      body.removeEventListener('wheel', stop);
    };
  }, [open, returning]);
  const savePosition = () => saveYouPosition(list.current?.parentElement);
  const follow = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest('a');
    const href = link?.getAttribute('href');
    if (!href?.startsWith('#/') || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (pushing) return;
    // Push the screen above the current tab while You is visible. Back (the arrow or the iPhone edge swipe)
    // then lands on that entry, whose snapshot shows You, and You is drawn there in place.
    trace('you', `open ${href} on top of You`);
    savePosition();
    void navigate(href.slice(1), { state: { fromYou: true, youParent: key } });
    setPushing(true);
  };
  return (
    <Sheet open onClose={() => { savePosition(); onClose(); }} title="More" done fullScreen historyStep returning={returning} pushing={pushing}>
      <div ref={list} onClickCapture={follow}><YouContent /></div>
    </Sheet>
  );
}
