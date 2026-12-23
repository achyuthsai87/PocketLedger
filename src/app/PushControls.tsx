import { alerts, type AlertKind } from '@/domain/alertProtocol';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLedger } from './ledger';
import { anyBusy, anyDirty } from './modalLayer';
import { OLD_WORKER_DAYS, OLD_WORKER_MAX, pushPlan } from '@/domain/pushSchedule';
import config from './push-config.json';
import { BellRing } from 'lucide-react';
import { Card, IconTile, Switch } from '@/components/ui';

// Each phone makes its own random token, so nobody types a key. Phones set up before 0.54.20 hold
// the owner's single-phone key instead; it's used only until the worker is updated.
const storage = 'pl-device-push-v2';
const legacyStorage = 'pl-device-push-v1';
const read = (name: string) => { try { return localStorage.getItem(name) || ''; } catch { return ''; } };
function deviceKey() {
  return read(storage) || read(legacyStorage);
}
function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// A token for this phone, made once (also for a phone that only has the old key).
function ensureToken() {
  const token = read(storage) || newToken();
  localStorage.setItem(storage, token);
  return token;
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
class Full extends Error {}
/** The reminder service takes new phones only with an invite code from the app's owner. */
class NeedInvite extends Error {}
async function asksForInvite(result: Response) {
  try { return (await result.clone().json() as { error?: string })?.error === 'invite'; } catch { return false; }
}
// The installed service worker can lag behind the page during an upgrade.
async function supportedKinds(kinds: AlertKind[]) {
  const worker = (await navigator.serviceWorker.ready).active;
  if (!worker || typeof MessageChannel === 'undefined') return;
  return new Promise<AlertKind[] | undefined>(resolve => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => finish(false), 1000);
    function finish(ok: boolean) {
      clearTimeout(timer);
      channel.port1.close();
      resolve(ok ? kinds : undefined);
    }
    channel.port1.onmessage = e => finish(e.data === 1);
    try { worker.postMessage('alert-version', [channel.port2]); } catch { finish(false); }
  });
}

async function update(token: string, subscription?: PushSubscription, times?: number[], kinds?: AlertKind[], invite?: string): Promise<void> {
  revision = Math.max(Date.now(), revision + 1);
  const result = await fetch(config.origin + '/v2/schedule', {
    method: subscription ? 'PUT' : 'DELETE',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: subscription ? JSON.stringify({ subscription: subscription.toJSON(), times, revision, ...(kinds && { version: 1, kinds }), ...(invite ? { invite } : {}) }) : undefined,
    redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000),
  });
  if (result.status === 403 && await asksForInvite(result)) throw new NeedInvite();
  // A worker not yet updated knows only the single-phone path.
  const legacy = read(legacyStorage);
  if (result.status === 403 && legacy) return updateLegacy(legacy, subscription, times);
  if (result.status === 429) throw new Full();
  if (!result.ok) throw new Error('Schedule unavailable');
  if (legacy) localStorage.removeItem(legacyStorage);
}
async function updateLegacy(key: string, subscription?: PushSubscription, times?: number[]): Promise<void> {
  revision = Math.max(Date.now(), revision + 1);
  const result = await fetch(config.origin + '/schedule', {
    method: subscription ? 'PUT' : 'DELETE',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: subscription ? JSON.stringify({ subscription: subscription.toJSON(), times, revision }) : undefined,
    redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000),
  });
  // An older worker refuses more than seven alerts or any past a week: send it what it takes.
  if (result.status === 400 && subscription && times) {
    const old = times.filter(t => t <= Date.now() + OLD_WORKER_DAYS * 86_400_000).slice(0, OLD_WORKER_MAX);
    if (old.length < times.length) return updateLegacy(key, subscription, old);
  }
  if (!result.ok) throw new Error('Schedule unavailable');
}

/**
 * Erasing the app's data also removes this phone from the reminder service, so no alerts arrive for data
 * that's gone. Best effort: offline, the service drops the phone after 36 days unused.
 */
export async function forgetPushDevice() {
  if (typeof caches !== 'undefined') await writing.then(() => caches.delete('pl-alert-zone')).catch(() => false);
  if (!deviceKey()) return;
  try { await update(ensureToken()); } catch { /* offline: the worker expires it */ }
  try { await (await navigator.serviceWorker?.ready)?.pushManager.getSubscription().then((s) => s?.unsubscribe()); } catch { /* already gone */ }
  for (const k of [storage, legacyStorage]) try { localStorage.removeItem(k); } catch { /* blocked */ }
  lastSent = '';
  report('');
}

// Every currency's dates, whichever one is on screen: the phone holds one schedule for all of them.
function scheduleStatus(next: number | undefined, timeZone: string) {
  if (!next) return 'Schedule updated. No payment alerts in the next five weeks.';
  const when = new Intl.DateTimeFormat('en-US', {
    timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(next);
  return `Schedule updated. Next payment alert scheduled for ${when}.`;
}

// Keep the ledger zone on this device so a delayed push can be classified after travel.
let writing = Promise.resolve();
function rememberAlerts(zone: string, previews: Record<number, string[]>) {
  writing = writing.then(async () => {
    try {
      const cache = await caches.open('pl-alert-zone');
      const scope = (await navigator.serviceWorker.ready).scope;
      await cache.put(new URL('alert-zone', scope), new Response(zone));
      await cache.put(new URL('payment-previews', scope), new Response(JSON.stringify(previews)));
    } catch { /* the service worker falls back to generic reminders */ }
  });
  return writing;
}

function schedule(L: ReturnType<typeof useLedger>) {
  return pushPlan({ state: L.fullState, recurring: L.fullRecurring, today: L.today,
    leadDays: L.settings.reminderLeadDays }, L.settings.timeZone, Date.now(), { morning: morningOn(), nightly: nightlyOn(), locale: L.settings.locale, savings: L.plans });
}
// The 7 PM "add today's transactions" alert is on unless turned off on this phone.
const morningKey = 'pl-push-morning';
function morningOn() {
  try { return localStorage.getItem(morningKey) !== 'off'; } catch { return true; }
}
const nightlyKey = 'pl-push-nightly';
function nightlyOn() {
  try { return localStorage.getItem(nightlyKey) !== 'off'; } catch { return true; }
}
export function useDailyPreferences() {
  const flags = useSyncExternalStore(listen, () => deviceKey() ? Number(morningOn()) + 2 * Number(nightlyOn()) : 0);
  return { morning: !!(flags & 1), nightly: !!(flags & 2) };
}
const scheduleListeners = new Set<() => void>();
// What this launch last sent. The first refresh after each launch always goes out, which also keeps
// the phone's subscription from expiring; after that only a changed schedule is sent.
let lastSent = '';

export function usePaymentPush() {
  const L = useLedger();
  useEffect(() => {
    if (!navigator.serviceWorker) return;
    function open(event: MessageEvent) {
      const to = Object.values(alerts).find(alert => alert.action === event.data?.type)?.route;
      if (event.source === navigator.serviceWorker.controller && to && !anyBusy() && !anyDirty()) location.hash = to;
    }
    navigator.serviceWorker.addEventListener('message', open);
    return () => navigator.serviceWorker.removeEventListener('message', open);
  }, []);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempt = 0;
    let generation = 0;
    async function refresh() {
      if (!deviceKey() || !L.settings.onboarded) return;
      const current = ++generation;
      try {
        const key = ensureToken();
        const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
        if (cancelled || current !== generation || key !== read(storage)) return;
        if (!sub || Notification.permission !== 'granted') {
          report('Permission or subscription lost. Turn reminders off and enable again.');
          return;
        }
        const { times, kinds, nextPayment, refreshAfter, previews } = schedule(L);
        await rememberAlerts(L.settings.timeZone, previews);
        if (cancelled || current !== generation || key !== read(storage)) return;
        clearTimeout(timer);
        if (refreshAfter) {
          report('Reminder delivery in progress. Keep the app open or reopen online in 16 minutes to sync changes.');
          timer = setTimeout(refresh, Math.max(1000, refreshAfter - Date.now()));
          return;
        }
        if (nextPayment) timer = setTimeout(refresh, Math.min(2_147_000_000, Math.max(1000, nextPayment - Date.now())));
        const supported = await supportedKinds(kinds);
        if (cancelled || current !== generation || key !== read(storage)) return;
        const sent = JSON.stringify([key, sub.toJSON(), times, supported, L.settings.timeZone]);
        if (sent === lastSent) {
          attempt = 0;
          report(scheduleStatus(nextPayment, L.settings.timeZone));
          return;
        }
        lastSent = '';
        await update(key, sub, times, supported);
        if (cancelled || current !== generation || key !== read(storage)) return;
        attempt = 0;
        lastSent = sent;
        if (!cancelled) report(scheduleStatus(nextPayment, L.settings.timeZone));
      } catch (error) {
        if (cancelled || current !== generation || !deviceKey()) return;
        if (!(error instanceof NeedInvite || error instanceof Full) && attempt < 3) {
          clearTimeout(timer);
          timer = setTimeout(refresh, [5000, 30000, 120000][attempt++]!);
          report('Couldn’t refresh reminders. Retrying automatically while PocketLedger is open.');
          return;
        }
        report(error instanceof NeedInvite
          ? 'This phone wasn’t opened for over a month, so reminders stopped. Turn them off, then on again with an invite code.'
          : 'Couldn’t refresh. Earlier alerts may still arrive. Reopen online.');
      }
    }
    function resume() {
      if (document.visibilityState === 'visible') {
        attempt = 0;
        void refresh();
      }
    }
    document.addEventListener('visibilitychange', resume);
    timer = setTimeout(refresh, 500);
    window.addEventListener('online', refresh);
    navigator.serviceWorker?.addEventListener('controllerchange', refresh);
    scheduleListeners.add(refresh);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', refresh);
      navigator.serviceWorker?.removeEventListener('controllerchange', refresh);
      scheduleListeners.delete(refresh);
    };
  }, [L]);
}

export function PushControls() {
  const L = useLedger();
  const [active, setActive] = useState(() => !!deviceKey());
  const [testResult, setTestResult] = useState('');
  const [busy, setBusy] = useState(false);
  const [morning, setMorning] = useState(morningOn);
  function changeMorning(on: boolean) {
    try { localStorage.setItem(morningKey, on ? 'on' : 'off'); } catch { return; }
    setMorning(on);
    listeners.forEach(fn => fn());
    scheduleListeners.forEach(fn => void fn());
  }
  const [nightly, setNightly] = useState(nightlyOn);
  // Shown once the service asks for an invite code (a new phone, or one away for over a month).
  const [invite, setInvite] = useState<string | null>(null);
  function changeNightly(on: boolean) {
    try { localStorage.setItem(nightlyKey, on ? 'on' : 'off'); } catch { /* stays as it was */ }
    setNightly(on);
    listeners.forEach(fn => fn());
    scheduleListeners.forEach(fn => void fn());
  }
  const message = useSyncExternalStore(listen, () => status);
  // Say why reminders can't be turned on here, instead of hiding the option.
  const installed = !!window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  const supported = 'Notification' in window && !!navigator.serviceWorker && 'PushManager' in window;
  const android = /Android/i.test(navigator.userAgent);
  if (!active && ((!installed && !android) || !supported)) {
    return (
      <Card>
        <div className="flex items-center gap-3">
          <IconTile tone="neutral"><BellRing className="size-5" aria-hidden /></IconTile>
          <div className="min-w-0 flex-1">
            <h2 className="[font:var(--type-row)] font-semibold">Phone reminders</h2>
            <p className="muted text-[15px]">{android ? 'Open PocketLedger in Chrome or Firefox on Android and allow site notifications.' : !installed
              ? 'To get reminders on your phone, add PocketLedger to your Home Screen (Share, then Add to Home Screen) and open it from there.'
              : 'This phone can’t receive reminders from the app. Update to iOS 16.4 or later and open PocketLedger from your Home Screen.'}</p>
          </div>
        </div>
      </Card>
    );
  }
  const testPush = async (local: boolean) => {
    setBusy(true);
    setTestResult('Checking notification permission and subscription…');
    try {
      if (!supported || Notification.permission !== 'granted') {
        setTestResult('Allow notifications and banners for PocketLedger in your phone’s settings → Notifications.');
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      if (local) {
        const { nextPayment, previews } = schedule(L);
        const preview = nextPayment && previews[nextPayment]?.join('\n');
        await registration.showNotification('PocketLedger · Test', {
          body: preview || 'This is a local banner test on this phone.',
        });
        setTestResult('Local test requested. If no banner appears, check notification settings and Do Not Disturb.');
        return;
      }
      const sub = await registration.pushManager.getSubscription();
      if (!sub) {
        setTestResult('This phone has no push subscription. Turn reminders off and back on with your invite code.');
        return;
      }
      const result = await fetch(config.origin + '/v2/schedule', {
        method: 'POST', headers: { Authorization: 'Bearer ' + deviceKey() },
        redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000),
      });
      if (result.ok) setTestResult('The push service accepted the test. If no alert appears within a minute, check notification permissions and Do Not Disturb.');
      else if (result.status === 429) setTestResult('Wait a minute before sending another test.');
      else if (result.status === 410) setTestResult('Registration expired. Turn reminders off and back on with your invite code.');
      else if (result.status === 502) setTestResult('The push service rejected the test. Check the reminder service configuration.');
      else setTestResult(`The reminder service could not send the test (HTTP ${result.status}).`);
    } catch { setTestResult(local ? 'This phone could not show the local test.' : 'Couldn’t reach the reminder service. Check your connection and try again.'); }
    finally { setBusy(false); }
  };
  async function toggle() {
    setTestResult('');
    setBusy(true);
    let created: PushSubscription | undefined;
    try {
      if (active) {
        await update(ensureToken());
        if (typeof caches !== 'undefined') await writing.then(() => caches.delete('pl-alert-zone')).catch(() => false);
        lastSent = '';
        localStorage.removeItem(storage);
        localStorage.removeItem(legacyStorage);
        setActive(false);
        report('Reminders turned off.');
        const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
        await sub?.unsubscribe().catch(() => false);
      } else {
        if (await Notification.requestPermission() !== 'granted') {
          report('Allow PocketLedger notifications in your phone’s settings first.');
          return;
        }
        const manager = (await navigator.serviceWorker.ready).pushManager;
        const existing = await manager.getSubscription();
        if (!existing) created = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: config.publicKey });
        const sub = existing ?? created;
        if (!sub) throw new Error();
        const { times, kinds, nextPayment, previews } = schedule(L);
        const token = read(storage) || newToken();
        const supported = await supportedKinds(kinds);
        await update(token, sub, times, supported, invite?.trim() || undefined);
        await rememberAlerts(L.settings.timeZone, previews);
        localStorage.setItem(storage, token);
        setInvite(null);
        lastSent = JSON.stringify([token, sub.toJSON(), times, supported, L.settings.timeZone]);
        setActive(true);
        scheduleListeners.forEach(fn => void fn());
        report(scheduleStatus(nextPayment, L.settings.timeZone));
      }
    } catch (error) {
      await created?.unsubscribe().catch(() => false);
      if (!active && error instanceof NeedInvite) {
        report(invite?.trim() ? 'That invite code didn’t work. Check it with the person who gave it to you.' : 'Enter the invite code you were given, then tap Turn on again.');
        setInvite(invite ?? '');
        return;
      }
      report(active ? 'Couldn’t finish turning off. Retry online.' : error instanceof Full
        ? 'Reminders can’t take new phones right now. Try again tomorrow.' : 'Couldn’t turn on. Check your connection and try again.');
    } finally { setBusy(false); }
  }
  return (
    <Card>
      <div className="flex items-center gap-3">
        <IconTile tone={active ? 'accent' : 'neutral'}><BellRing className="size-5" aria-hidden /></IconTile>
        <div className="min-w-0 flex-1">
          <h2 className="[font:var(--type-row)] font-semibold">Phone reminders</h2>
          <p className="muted text-[15px]">{active ? `On · payment reminders at 9 AM on warning and due dates, savings at 10 AM on contribution days${nightly ? ', evening check at 7 PM' : ''}` : 'Off · reminders show only in the app'}</p>
        </div>
      </div>
      <div className="mt-2 border-t border-line pt-1">
        <Switch label="Safe to Spend at 9:30 AM" hint="Shows your available amount and daily pace on your lock screen" checked={morning} onChange={changeMorning} />
        <Switch label="Evening check at 7 PM" hint="Every day, even if you’ve already logged transactions" checked={nightly} onChange={changeNightly} />
      </div>
      <p className="muted mt-2 text-[15px]">Payment and savings alerts show names, amounts and due dates, including on your lock screen if previews are allowed. PocketLedger builds these previews on this phone. Alerts use your ledger’s time zone. Cloudflare receives the alert times, categories and this phone’s push subscription. Each phone is turned on separately. Alerts are scheduled five weeks ahead, so open the app online at least once a month.</p>
      {!active && invite !== null && (
        <label className="mt-3 block">
          <span className="text-[15px] font-semibold">Invite code</span>
          <input className="input mt-1" value={invite} onChange={(e) => setInvite(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={128} />
          <span className="muted mt-1 block text-[13px]">Only people the app’s owner invites can turn on phone reminders.</span>
        </label>
      )}
      <button type="button" className={`btn ${active ? '' : 'btn-primary'} mt-3 min-h-11 w-full`} disabled={busy || (!active && invite !== null && !invite.trim())}
        onClick={toggle}>{busy ? 'Updating…' : active ? 'Turn off phone reminders' : 'Turn on phone reminders'}</button>
      {active && <button type="button" className="btn mt-2 min-h-11 w-full" disabled={busy} onClick={() => testPush(false)}>Send test notification</button>}
      {active && <button type="button" className="mt-1 min-h-11 w-full text-accent" disabled={busy} onClick={() => testPush(true)}>Test banner on this phone only</button>}
      {testResult && <p role="status" className="mt-2 text-[15px]">{testResult}</p>}
      {message && <p role="status" className="muted mt-2 text-[15px]">{message}</p>}
    </Card>
  );
}
