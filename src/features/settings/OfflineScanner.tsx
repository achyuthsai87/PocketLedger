import { useEffect, useState } from 'react';
import { Card } from '@/components/ui';
import { checkScanner } from './scannerFiles';

export function OfflineScanner() {
  const [status, setStatus] = useState('Checking scanner…');
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  function check(download: boolean, signal?: AbortSignal) {
    return checkScanner(download, (done, total) => {
      if (!signal?.aborted) setStatus(`Preparing scanner · ${Math.floor(done * 100 / total)}%`);
    }, signal).then(result => {
      if (signal?.aborted) return;
      setReady(result.ready);
      setStatus(result.ready ? 'Ready offline' : `Download remaining · ${Math.ceil(result.remaining / 1e6)} MB`);
    }).catch((error: unknown) => {
      if (!signal?.aborted) {
        setReady(false);
        setStatus(!navigator.serviceWorker?.controller
          ? 'Reopen the app online to enable offline scanning.'
          : error instanceof DOMException && error.name === 'QuotaExceededError'
            ? 'Free up device storage and try again.'
            : 'Couldn’t verify scanner files. Reconnect and try again.');
      }
    }).finally(() => {
      if (!signal?.aborted) setBusy(false);
    });
  }
  useEffect(() => {
    const controller = new AbortController();
    void check(false, controller.signal);
    return () => controller.abort();
  }, []);
  return <Card title="Offline receipt scanner">
    <p role="status" className="muted text-sm">{status}</p>
    <button type="button" className="btn mt-3" disabled={busy} onClick={() => {
      setBusy(true);
      setStatus('Preparing scanner…');
      void check(true);
    }}>
      {ready ? 'Verify scanner files' : 'Prepare offline receipt scanner'}
    </button>
  </Card>;
}
