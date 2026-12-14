import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo } from 'react';
import { BookCheck, CalendarClock, CalendarSync, CreditCard, DatabaseBackup, Landmark, ListChecks, Scale, Settings as Cog, ShieldCheck, Tags, Trash2 } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useSync } from '@/app/sync';
import { Card, ListLink, Page } from '@/components/ui';
import { getDb } from '@/data/db';
import { getMeta } from '@/data/repo';
import { checkBooks } from '@/domain/journal';
import { dueOccurrences } from '@/domain/recurring';

export function More() {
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
  const cards = L.state.accounts.filter((a) => a.accountType === 'credit_card' && !a.isArchived).length;
  const deleted = L.state.entries.filter((e) => e.deletedAt && e.kind !== 'opening').length;
  const dueCount = useMemo(() => dueOccurrences(L.recurring, L.today).length, [L.recurring, L.today]);
  const booksOk = useMemo(() => checkBooks(L.state).ok, [L.state]);
  return (
    <Page title="More">
      <Card>
        <ListLink to="/accounts" icon={<Landmark className="size-5" aria-hidden />} label="Accounts" detail={String(L.state.accounts.filter((a) => !a.isArchived).length)} />
        <ListLink to="/cards" icon={<CreditCard className="size-5" aria-hidden />} label="Credit cards" detail={cards ? String(cards) : undefined} />
        <ListLink to="/debt" icon={<Scale className="size-5" aria-hidden />} label="Debt overview" />
        <ListLink to="/recurring" icon={<CalendarSync className="size-5" aria-hidden />} label="Bills & recurring" detail={dueCount ? `${dueCount} due` : L.recurring.length ? String(L.recurring.length) : undefined} />
        <ListLink to="/planner" icon={<CalendarClock className="size-5" aria-hidden />} label="Debt payoff planner" />
      </Card>
      <Card>
        <ListLink to="/backup" icon={<DatabaseBackup className="size-5" aria-hidden />} label="Backup & Sync" detail={backupDetail} />
        <ListLink to="/categories" icon={<Tags className="size-5" aria-hidden />} label="Categories" />
        <ListLink to="/books" icon={<BookCheck className="size-5" aria-hidden />} label="Books check" detail={booksOk ? 'Balanced' : 'Needs attention'} />
        <ListLink to="/settings" icon={<Cog className="size-5" aria-hidden />} label="Settings" />
        <ListLink to="/deleted" icon={<Trash2 className="size-5" aria-hidden />} label="Recently deleted" detail={deleted ? String(deleted) : undefined} />
        <ListLink to="/about" icon={<ShieldCheck className="size-5" aria-hidden />} label="Privacy & about" />
      </Card>
      <p className="muted flex items-center gap-2 px-1 text-[13px]"><ListChecks className="size-4" aria-hidden />Your data lives only in this browser on this device.</p>
    </Page>
  );
}
