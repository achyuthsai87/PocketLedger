import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLedger } from './ledger';
import { anyBusy, anyDirty } from './modalLayer';
import { pushTimes } from '@/domain/pushSchedule';
import config from './push-config.json';

const storage = 'pl-device-push-v1';
function deviceKey() {
  try { return localStorage.getItem(storage) || ''; } catch { return ''; }
}
const listeners = new Set<() => void>();
function listen(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
let status = '';
function report(value: string) {
  status = value;
  listeners.forEach(fn => fn());
}
let revision = 0;
async function update(key: string, subscription?: PushSubscription, times?: number[]) {
  revision = Math.max(Date.now(), revision + 1);
  const result = await fetch(config.origin + '/schedule', {
    method: subscription ? 'PUT' : 'DELETE',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: subscription ? JSON.stringify({ subscription: subscription.toJSON(), times, revision }) : undefined,
    redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000),
  });
  if (!result.ok) throw new Error('Schedule unavailable');
}

function schedule(L: ReturnType<typeof useLedger>) {
  return pushTimes({ state: L.state, recurring: L.recurring, today: L.today,
    leadDays: L.settings.reminderLeadDays }, L.settings.timeZone);
}

export function usePaymentPush() {
  const L = useLedger();
  useEffect(() => {
    if (!navigator.serviceWorker) return;
    function open(event: MessageEvent) {
      if (event.source === navigator.serviceWorker.controller && event.data?.type === 'open-payment-reminders'
        && !anyBusy() && !anyDirty()) location.hash = '/notifications';
    }
    navigator.serviceWorker.addEventListener('message', open);
    return () => navigator.serviceWorker.removeEventListener('message', open);
  }, []);
  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      const key = deviceKey();
      if (!key || !L.settings.onboarded) return;
      try {
        const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
        if (cancelled || key !== deviceKey()) return;
        if (!sub || Notification.permission !== 'granted') {
          report('Permission or subscription lost. Turn reminders off and enable again.');
          return;
        }
        await update(key, sub, schedule(L));
        if (!cancelled) report('Schedule updated.');
      } catch {
        if (!cancelled) report('Couldn’t refresh. Earlier alerts may still arrive. Reopen online.');
      }
    }
    const timer = setTimeout(refresh, 500);
    window.addEventListener('online', refresh);
    return () => { cancelled = true; clearTimeout(timer); window.removeEventListener('online', refresh); };
  }, [L]);
}

export function PushControls() {
  const L = useLedger();
  const [active, setActive] = useState(() => !!deviceKey());
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState('');
  const message = useSyncExternalStore(listen, () => status);
  if (!active && (!window.matchMedia?.('(display-mode: standalone)').matches ||
    !('Notification' in window) || !navigator.serviceWorker || !('PushManager' in window))) return null;
  async function toggle() {
    setBusy(true);
    let created: PushSubscription | undefined;
    try {
      if (active) {
        await update(deviceKey());
        localStorage.removeItem(storage);
        setActive(false);
        report('Reminders turned off.');
        const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
        await sub?.unsubscribe().catch(() => false);
      } else {
        if (await Notification.requestPermission() !== 'granted') {
          report('Allow PocketLedger notifications in iPhone Settings first.');
          return;
        }
        const manager = (await navigator.serviceWorker.ready).pushManager;
        const existing = await manager.getSubscription();
        if (!existing) created = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: config.publicKey });
        const sub = existing ?? created;
        if (!sub) throw new Error();
        await update(key.trim(), sub, schedule(L));
        localStorage.setItem(storage, key.trim());
        setKey('');
        setActive(true);
        report('Schedule updated.');
      }
    } catch {
      await created?.unsubscribe().catch(() => false);
      report(active ? 'Couldn’t finish turning off. Retry online.' : 'Check your activation key, connection and notification permission.');
    } finally { setBusy(false); }
  }
  return <details className="card">
    <summary className="font-semibold">iPhone reminders · {active ? 'On' : 'Off'}</summary>
    <p className="muted my-3 text-sm">One private alert at 9 AM on lead and due dates in your ledger time zone.
      Cloudflare receives only delivery times and a push subscription for one iPhone. Enabling replaces the previous phone.
      Open online weekly and after payments to keep alerts current.</p>
    {!active && <input className="w-full rounded-xl border p-3" type="password" autoComplete="off"
      placeholder="Private activation key" aria-label="Private activation key" value={key} onChange={e => setKey(e.target.value)} />}
    <button className="min-h-11 font-semibold text-accent" disabled={busy || (!active && !key.trim())}
      onClick={toggle}>{busy ? 'Updating…' : active ? 'Turn off reminders' : 'Enable reminders'}</button>
    <p role="status" className="text-sm">{message}</p>
  </details>;
}
