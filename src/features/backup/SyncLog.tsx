import { ReceiptVersion } from './ReceiptRecovery';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { History, Undo2 } from 'lucide-react';
import { useFmt } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, StatusBadge } from '@/components/ui';
import { getDb, type SyncHistoryRow } from '@/data/db';
import { recentHistory, recoverDiscarded } from '@/data/sync';
import { describeRecord } from '@/data/syncModel';

const KIND: Record<SyncHistoryRow['kind'], string> = {
  sync: 'Sync', connect: 'Connection', download: 'Downloaded from sheet', replace: 'Sheet replaced', resolution: 'Conflict resolved', secret: 'Secret', verify: 'Sheet check',
};

function counts(r: SyncHistoryRow): string {
  const part = (label: string, c?: { added: number; changed: number; removed: number }) => {
    if (!c) return '';
    const bits = [c.added && `${c.added} new`, c.changed && `${c.changed} changed`, c.removed && `${c.removed} removed`].filter(Boolean);
    return bits.length ? `${label} ${bits.join(', ')}` : '';
  };
  return [part('Sent', r.uploaded), part('Received', r.downloaded), r.conflicts ? `${r.conflicts} conflict${r.conflicts === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
}

/** Recent syncs on this device: counts and outcomes only (no transaction details). */
export function SyncHistoryCard() {
  const fmt = useFmt();
  const [failuresOnly, setFailuresOnly] = useState(false);
  const [all, setAll] = useState(false);
  const rows = useLiveQuery(() => recentHistory(getDb(), 200), []);
  if (!rows?.length) return null;
  const matching = rows.filter((r) => r.kind !== 'resolution' && (!failuresOnly || r.result === 'failed'));
  const shown = all ? matching : matching.slice(0, 2);
  return (
    <Card title="Sync history" action={<button type="button" className="chip" aria-pressed={failuresOnly} onClick={() => setFailuresOnly((v) => !v)}>Failures only</button>}>
      {!shown.length ? <p className="muted text-sm">{failuresOnly ? 'No recent failures.' : 'Nothing yet.'}</p> : (
        <ul className="flex flex-col divide-y divide-line text-sm">
          {shown.map((r) => (
            <li key={r.id} className="flex flex-col py-2">
              <div className="row">
                <span className="flex items-center gap-2"><History className="size-4 text-ink2" aria-hidden />{KIND[r.kind]}</span>
                <StatusBadge tone={r.result === 'ok' ? 'good' : r.result === 'held' ? 'warn' : 'bad'}>{r.result === 'ok' ? 'Done' : r.result === 'held' ? 'Paused' : 'Failed'}</StatusBadge>
              </div>
              <span className="muted text-[13px]">{fmt.time(r.at)}{counts(r) ? ` · ${counts(r)}` : ''}</span>
              {(r.note || r.error) && <span className={`text-[13px] ${r.error ? 'text-bad' : 'muted'}`}>{r.error ?? r.note}</span>}
            </li>
          ))}
        </ul>
      )}
      <ShowMore hidden={matching.length - shown.length} all={all} onToggle={() => setAll((v) => !v)} />
      <p className="muted mt-2 text-[13px]">The last 7 days, kept on this device only. It never includes what your transactions say.</p>
    </Card>
  );
}

/** Versions you didn't choose in a conflict, so a wrong choice can be undone. */
export function RecoveryCard() {
  const fmt = useFmt();
  const { toast, confirm } = useUI();
  const [busy, setBusy] = useState<string | null>(null);
  const rows = useLiveQuery(() => getDb().syncHistory.orderBy('at').reverse().filter((r) => r.kind === 'resolution' && !!r.recovery && !r.recovery.recoveredAt).limit(10).toArray(), []);
  if (!rows?.length) return null;
  const bringBack = async (r: SyncHistoryRow) => {
    if (busy || !r.recovery) return;
    const ok = await confirm({ title: 'Bring back the other version?', message: 'It replaces the current version of this record on this device (after the usual checks) and then syncs like any change.', confirmLabel: 'Bring it back' });
    if (!ok) return;
    setBusy(r.id);
    try {
      await recoverDiscarded(getDb(), r.id);
      toast('The other version is back');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t bring it back. Nothing was changed.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card title="Recovery copies">
      <p className="muted mb-2 text-[13px]">When you resolve a conflict, the version you didn’t choose is kept here (on this device only).</p>
      <ul className="flex flex-col divide-y divide-line text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-1 py-2">
            <span className="muted text-[13px]">{fmt.time(r.at)} · {r.recovery?.kept === 'device' ? 'You kept this device’s version' : 'You used the sheet’s version'}</span>
            <ReceiptVersion json={r.recovery?.discardedJson ?? null} />
            <span>Other version: {describeRecord(r.recovery?.tab ?? '', r.recovery?.discardedJson ?? null)}</span>
            <button type="button" className="btn self-start" disabled={!!busy} onClick={() => void bringBack(r)}><Undo2 className="size-4" aria-hidden />Bring it back</button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Toggles a history list between its latest two entries and everything kept. */
export function ShowMore({ hidden, all, onToggle }: { hidden: number; all: boolean; onToggle: () => void }) {
  if (!all && hidden <= 0) return null;
  return <button type="button" className="btn btn-ghost mt-1 w-full" aria-expanded={all} onClick={onToggle}>{all ? 'Show less' : `Show ${hidden} more`}</button>;
}
