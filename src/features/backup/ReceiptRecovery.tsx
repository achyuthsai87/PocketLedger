import { useState } from 'react';
import { getDb } from '@/data/db';
import { restoreReceiptFile } from '@/data/receiptDrive';
import { isReceiptPage, isReceiptRef } from '@/domain/receiptRef';
import { DriveReceipt } from '../transactions/DriveReceipt';

export function ReceiptVersion({ json }: { json: string | null }) {
  if (!json) return null;
  let entry;
  try { entry = JSON.parse(json)?.entry; } catch { return null; }
  if (isReceiptRef(entry?.receiptRef)) {
    return <details key={entry.receiptRef}><summary>Receipt {entry.receiptRef.slice(7, 19)}…</summary>
      <DriveReceipt reference={entry.receiptRef} allowExport />
    </details>;
  }
  if (isReceiptPage(entry?.receipt)) return <details><summary>Attached photo</summary>
    <img alt="Receipt for this version" src={entry.receipt} /></details>;
  return null;
}

export function MissingReceipt({ reference, onRestored }: { reference: string; onRestored: () => void }) {
  const [file, setFile] = useState<File>();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function restore() {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    try {
      if (file.size > 5_000_000) throw new Error('This file exceeds the receipt size limit.');
      await restoreReceiptFile(getDb(), reference, await file.text(), password);
      onRestored();
      setFile(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Recovery failed.');
    } finally {
      setBusy(false);
      setPassword('');
    }
  }
  return <details className="my-2">
    <summary>Missing receipt {reference.slice(7, 19)}…</summary>
    <p>On the original device, open the transaction and save its encrypted recovery file. You can also use the matching .enc.json file from Drive.</p>
    <label>Encrypted receipt file<input type="file" accept=".json" disabled={busy}
      onChange={e => setFile(e.target.files?.[0])} /></label>
    <label>Original backup password<input type="password" className="input" value={password}
      autoComplete="off" disabled={busy} onChange={e => setPassword(e.target.value)} /></label>
    <button className="btn" type="button" disabled={!file || busy} onClick={() => void restore()}>Restore receipt</button>
    {error && <p role="alert">{error}</p>}
  </details>;
}
