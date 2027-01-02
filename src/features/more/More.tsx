import { SheetOpen } from '@/app/sheetOpen';
import { rememberPositions, savedOffset } from '@/app/sessionState';
import { useContext, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ChevronRight, Hash, RefreshCw, SlidersHorizontal, Palette, TrendingUp, BookCheck, CalendarClock, CalendarSync, CreditCard, DatabaseBackup, Info, Landmark, Scale, Settings as Cog, Tags, Trash2, UserRound } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useSync } from '@/app/sync';
import { trace } from '@/app/trace';
import { ListLink, Page, SectionTitle, Sheet } from '@/components/ui';
import { tagUsage } from '@/domain/tags';
import { BACKUP_LABEL, useLastCopy } from '@/features/backup/status';
import { checkBooks } from '@/domain/journal';

/** Everything that used to be the More tab: money screens, data and safety, preferences. */
function YouContent() {
  const L = useLedger();
  const fmt = useFmt();
  const cloud = useSync();
  const backup = BACKUP_LABEL[cloud.backupStatus];
  const reviewBackup = backup.tone === 'warn' || backup.tone === 'bad';
  const tags = useMemo(() => tagUsage(L.fullState.entries).length, [L.fullState.entries]);
  const newest = useLastCopy();
  const current = cloud.backupStatus === 'completed' && !cloud.pending && (!cloud.connection || cloud.syncStatus === 'synced');
  const backupDetail = current ? 'Up to date' : newest ? `${newest.what} ${fmt.date(newest.at.slice(0, 10), 'short')}` : cloud.connection ? 'Not synced yet' : 'Never backed up';
  const open = L.state.accounts.filter((a) => !a.isArchived);
  const cards = open.filter((a) => a.accountType === 'credit_card').length;
  const deleted = L.state.entries.filter((e) => e.deletedAt && e.kind !== 'opening').length;
  const booksOk = useMemo(() => checkBooks(L.fullState).ok, [L.fullState]);
  const name = L.settings.ownerName?.trim();
  const theme = L.settings.theme === 'dark' ? 'Dark' : L.settings.theme === 'light' ? 'Light' : 'System';
  return (
    <div className="you-content flex flex-col gap-[var(--section-gap)]">
      <Link to="/settings?section=name" className="card flex min-w-0 items-center gap-3 active:opacity-70">
        <span className="grid size-14 flex-none place-items-center rounded-full bg-[image:var(--avatar)] text-[24px] font-semibold text-white" aria-hidden>
          {name ? name.charAt(0).toUpperCase() : <UserRound className="size-7" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[22px] font-semibold">{name || 'Your name'}</span>
          <span className="muted block text-[15px]">Edit profile</span>
        </span>
        <ChevronRight className="size-4 flex-none text-ink2" aria-hidden />
      </Link>
      {reviewBackup && (
        <Link to="/backup" className="flex min-h-11 items-center gap-2 px-2 text-warn">
          <DatabaseBackup className="size-5 flex-none" aria-hidden />
          <span className="flex-1">{cloud.backupStatus === 'due' ? 'Backup overdue' : cloud.backupStatus === 'waiting' ? 'Backup waiting for connection' : backup.text}</span>
          Review <ChevronRight className="size-4" aria-hidden />
        </Link>
      )}
      <SectionTitle title="Money" />
      <div className="card py-1">
        <ListLink plain to="/accounts" icon={<Landmark className="size-5" aria-hidden />} label="Accounts" detail={String(open.length)} />
        <ListLink plain to="/investments" icon={<TrendingUp className="size-5" aria-hidden />} label="Investments" />
        <ListLink plain to="/cards" icon={<CreditCard className="size-5" aria-hidden />} label="Credit cards" detail={String(cards)} />
        <ListLink plain to="/recurring" icon={<CalendarSync className="size-5" aria-hidden />} label="Bills & recurring" detail={String(L.recurring.length)} />
        <ListLink plain to="/people" icon={<Landmark className="size-5" />} label="People & IOUs"/>
      </div>

      <SectionTitle title="Planning" />
      <div className="card py-1">
        <ListLink plain to="/debt" icon={<Scale className="size-5" aria-hidden />} label="Debt overview" />
        <ListLink plain to="/planner" icon={<CalendarClock className="size-5" aria-hidden />} label="Payoff planner" />
      </div>

      <SectionTitle title="Organization" />
      <div className="card py-1">
        <ListLink plain to="/categories" icon={<Tags className="size-5" aria-hidden />} label="Categories" detail={String(L.state.categories.filter((c) => !c.isArchived).length)} />
        <ListLink plain to="/settings?section=tags" icon={<Hash aria-hidden />} label="Tags" detail={String(tags)} />
        <ListLink plain to="/tools" icon={<SlidersHorizontal className="size-5" />} label="Shortcuts, rules & rates"/>
      </div>

      <SectionTitle title="Preferences" />
      <div className="card py-1">
        <ListLink plain to="/settings?section=appearance" icon={<Palette className="size-5" aria-hidden />} label="Personalization" detail={theme} />
        <ListLink plain to="/settings" icon={<Cog className="size-5" aria-hidden />} label="Money settings" detail={L.base} />
      </div>

      <SectionTitle title="Data & safety" />
      <div className="card py-1">
        <ListLink plain to="/backup" icon={<DatabaseBackup className="size-5" aria-hidden />} label="Backup & sync" detail={reviewBackup ? backup.text : newest ? <span className="font-semibold text-good">{backupDetail}</span> : backupDetail} />
        <ListLink plain to="/books" icon={<BookCheck className="size-5" aria-hidden />} label="Books check" detail={<span className={`font-semibold ${booksOk ? 'text-good' : 'text-warn'}`}>{booksOk ? 'Matched' : 'Needs attention'}</span>} />
        <ListLink plain to="/deleted" icon={<Trash2 className="size-5" aria-hidden />} label="Recently deleted" detail={String(deleted)} />
      </div>

      <SectionTitle title="About" />
      <div className="card py-1">
        <ListLink plain to="/about" icon={<Info className="size-5" aria-hidden />} label="Privacy & about" />
        <ListLink plain to="/settings?section=updates" icon={<RefreshCw aria-hidden />} label="App updates" detail={`v${__APP_VERSION__}`} />
      </div>

    </div>
  );
}

/** The You screen at its own address (old More links and direct visits). */
export function More() {
  return <Page title="You"><YouContent /></Page>;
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
    <Sheet open onClose={() => { savePosition(); onClose(); }} title="You" done fullScreen historyStep returning={returning} pushing={pushing}>
      <div ref={list} onClickCapture={follow}><YouContent /></div>
    </Sheet>
  );
}
