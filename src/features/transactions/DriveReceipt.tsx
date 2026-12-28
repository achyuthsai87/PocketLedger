import { ReceiptExport } from './ReceiptExport';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { getDb } from '@/data/db';
import { downloadReceipt, receiptRecoveryFile, ReceiptPasswordRequired } from '@/data/receiptDrive';

export function DriveReceipt({ reference, allowExport }: { reference: string; allowExport?: boolean }) {
  const pending = useLiveQuery(() => getDb().meta.get('receipt:' + reference).then(Boolean), [reference]);
  const [pages, setPages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  async function saveCopy() {
    setBusy(true);
    setError('');
    try {
      const file = await receiptRecoveryFile(getDb(), reference);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save recovery file.');
    } finally {
      setBusy(false);
    }
  }
  async function load() {
    setBusy(true);
    setError('');
    try {
      setPages(await downloadReceipt(getDb(), reference, password));
      setNeedsPassword(false);
    } catch (e) {
      setNeedsPassword(e instanceof ReceiptPasswordRequired);
      setError(e instanceof Error ? e.message : 'Could not load the receipt.');
    } finally {
      setPassword('');
      setBusy(false);
    }
  }
  return <section className="card mb-3 space-y-2 p-4">
    {pending && <p>Drive upload pending. These compressed photos are stored on this device.</p>}
    {pending && <button className="btn" type="button" disabled={busy} onClick={() => void saveCopy()}>Save encrypted recovery file</button>}
    {(pending || allowExport) && pages.length > 0 && <ReceiptExport pages={pages} />}
    {needsPassword && <input type="password" aria-label="Original backup password" className="input"
      autoComplete="off" value={password} disabled={busy} onChange={e => setPassword(e.target.value)} />}
    {pages.length ? <button className="btn" type="button" onClick={() => setPages([])}>Close receipt</button>
      : <button className="btn" type="button" disabled={busy} onClick={() => void load()}>
        {busy ? 'Loading receipt…' : needsPassword ? 'Unlock receipt' : pending ? 'View compressed receipt' : 'View receipt from Drive'}
      </button>}
    {error && <p role="alert" className="text-bad text-sm">{error}</p>}
    {pages.map((src, i) => <img key={i} className="w-full" loading="lazy" src={src} alt={'Receipt page ' + (i + 1)} />)}
  </section>;
}
