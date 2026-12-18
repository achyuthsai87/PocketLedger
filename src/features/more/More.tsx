import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, type MouseEvent } from 'react';
import { useNavigate } from 'react-router';
import { BookCheck, CalendarClock, CalendarSync, CreditCard, DatabaseBackup, Info, Landmark, Scale, Settings as Cog, Tags, Trash2, UserRound } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useSync } from '@/app/sync';
import { afterLayersSettle } from '@/app/backDismiss';
import { FROM_YOU, ListLink, Page, SectionTitle, Sheet, StatusBadge } from '@/components/ui';
import { getDb } from '@/data/db';
import { getMeta } from '@/data/repo';
import { checkBooks } from '@/domain/journal';
import { dueOccurrences } from '@/domain/recurring';
import { paymentRequired, upcomingPayments } from '@/domain/debt';

/** Everything that used to be the More tab: money screens, data and safety, preferences. */
function YouContent() {
  const L = useLedger();
  const fmt = useFmt();
  const last = useLiveQuery(async () => {
    const db = getDb();
    const [a, b] = await Promise.all([getMeta<string>(db, 'lastBackup:json'), getMeta<string>(db, 'lastBackup:json-encrypted')]);
    return [a, b].filter(Boolean).sort().pop() ?? null;
  }, []);
  const cloud = useSync();
  // The latest of: a file you saved, a Drive backup, a sheet sync (whichever is newest).
  const newest = [
    last ? { at: last, what: 'Backup' } : null,
    cloud.drive?.lastSuccessAt ? { at: cloud.drive.lastSuccessAt, what: 'Drive backup' } : null,
    cloud.sync?.lastSuccessAt ? { at: cloud.sync.lastSuccessAt, what: 'Synced' } : null,
  ].filter((x): x is { at: string; what: string } => !!x).sort((x, y) => x.at.localeCompare(y.at)).pop();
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
  return (
    <div className="flex flex-col gap-[var(--section-gap)]">
      <div className="card flex items-center gap-4">
        <span className="grid size-16 flex-none place-items-center rounded-full bg-[image:var(--hero)] text-[26px] font-semibold text-white">
          {name ? name.charAt(0).toUpperCase() : <UserRound className="size-7" aria-hidden />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[21px] font-semibold">{name || 'You'}</span>
          <span className="muted block text-[14px]">{L.base} · on this device</span>
        </span>
        <StatusBadge tone={booksOk ? 'good' : 'warn'}>{booksOk ? 'All good' : 'Check books'}</StatusBadge>
      </div>

      <SectionTitle title="Money" />
      <div className="card py-1">
        <ListLink to="/accounts" icon={<Landmark className="size-5" aria-hidden />} label="Accounts" detail={String(open.length)} />
        <ListLink to="/cards" icon={<CreditCard className="size-5" aria-hidden />} label="Credit cards"
          detail={nextCard?.amountMinor ? `${fmt.money(nextCard.amountMinor, nextCard.currency)} due ${fmt.date(nextCard.dueDate, 'short')}` : cards ? String(cards) : undefined} />
        <ListLink to="/recurring" icon={<CalendarSync className="size-5" aria-hidden />} label="Bills & recurring" detail={dueCount ? `${dueCount} due` : L.recurring.length ? String(L.recurring.length) : undefined} />
        <ListLink to="/debt" icon={<Scale className="size-5" aria-hidden />} label="Debt overview" detail={t?.liabilities ? `${fmt.money(t.liabilities, L.base)} owed` : undefined} />
        <ListLink to="/planner" icon={<CalendarClock className="size-5" aria-hidden />} label="Payoff planner" />
      </div>

      <SectionTitle title="Data & safety" />
      <div className="card py-1">
        <ListLink to="/backup" icon={<DatabaseBackup className="size-5" aria-hidden />} label="Backup & sync" detail={backupDetail} />
        <ListLink to="/books" icon={<BookCheck className="size-5" aria-hidden />} label="Books check" detail={<span className={`font-semibold ${booksOk ? 'text-good' : 'text-warn'}`}>{booksOk ? 'Balanced' : 'Needs attention'}</span>} />
        <ListLink to="/deleted" icon={<Trash2 className="size-5" aria-hidden />} label="Recently deleted" detail={deleted ? `${deleted} ${deleted === 1 ? 'item' : 'items'}` : undefined} />
      </div>

      <SectionTitle title="Preferences" />
      <div className="card py-1">
        <ListLink to="/categories" icon={<Tags className="size-5" aria-hidden />} label="Categories" detail={String(L.state.categories.filter((c) => !c.isArchived).length)} />
        <ListLink to="/settings" icon={<Cog className="size-5" aria-hidden />} label="Settings" />
        <ListLink to="/about" icon={<Info className="size-5" aria-hidden />} label="Privacy & about" detail={`v${__APP_VERSION__}`} />
      </div>
      <p className="muted px-1 text-[13px]">Your data lives only in this browser on this device.</p>
    </div>
  );
}

/** The You screen at its own address (old More links and direct visits). */
export function More() {
  return <Page title="You"><YouContent /></Page>;
}

/** Opened from the avatar on any main tab. A link inside closes the sheet first, then opens its screen. */
export function YouSheet({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const follow = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest('a');
    const href = link?.getAttribute('href');
    if (!href?.startsWith('#/') || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onClose();
    afterLayersSettle(() => void navigate(href.slice(1), { state: FROM_YOU }));
  };
  return (
    <Sheet open onClose={onClose} title="You" done fixedViewport>
      <div onClickCapture={follow}><YouContent /></div>
    </Sheet>
  );
}
