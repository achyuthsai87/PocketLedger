import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * App updates. The installed app keeps working offline from its cached
 * files; a new version is downloaded in the background and waits until you
 * choose to apply it, so nothing changes in the middle of an entry. Your
 * data lives in IndexedDB and is untouched by updates: no reinstalling and
 * no re-entering settings.
 *
 * Checks happen when the app opens, when it comes back to the foreground
 * (at most once every 30 minutes) and when you tap "Check for updates".
 */

export type CheckResult = 'available' | 'current' | 'unsupported' | 'offline' | 'error';

export interface Updates {
  /** Service workers can run here (not in some embedded previews). */
  supported: boolean;
  /** A new version is downloaded and ready to apply. */
  ready: boolean;
  checking: boolean;
  /** Update was tapped: switching to the new version and reloading. */
  applying: boolean;
  lastChecked: number | null;
  check: () => Promise<CheckResult>;
  /** Switch to the waiting version and reload. */
  apply: () => Promise<void>;
  dismiss: () => void;
  dismissed: boolean;
}

const Ctx = createContext<Updates | null>(null);

export function useUpdates(): Updates {
  const v = useContext(Ctx);
  if (!v) throw new Error('useUpdates outside UpdateProvider');
  return v;
}

const AUTO_CHECK_MS = 30 * 60 * 1000;

/** Wait until a new version has finished downloading (or failed). */
function settled(sw: ServiceWorker, ms = 30_000): Promise<void> {
  if (sw.state !== 'installing') return Promise.resolve();
  return new Promise((resolve) => {
    const t = window.setTimeout(resolve, ms);
    sw.addEventListener('statechange', () => {
      if (sw.state !== 'installing') {
        window.clearTimeout(t);
        resolve();
      }
    });
  });
}

export function UpdateProvider({ children }: { children: ReactNode }) {
  const reg = useRef<ServiceWorkerRegistration | null>(null);
  const [registered, setRegistered] = useState(false);
  const [checking, setChecking] = useState(false);
  const [lastChecked, setLastChecked] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [applying, setApplying] = useState(false);
  const { needRefresh: [needRefresh] } = useRegisterSW({
    onRegisteredSW: (_url, r) => {
      if (r) {
        reg.current = r;
        setRegistered(true);
      }
    },
    onRegisterError: () => undefined,
  });
  const supported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && registered;

  const check = useCallback(async (): Promise<CheckResult> => {
    const r = reg.current;
    if (!r) return 'unsupported';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
    setChecking(true);
    try {
      await r.update();
      // Only say "ready" once the new version has fully downloaded.
      if (r.installing) await settled(r.installing);
      setLastChecked(Date.now());
      if (r.waiting) {
        setWaiting(true);
        setDismissed(false);
        return 'available';
      }
      return 'current';
    } catch {
      return navigator.onLine === false ? 'offline' : 'error';
    } finally {
      setChecking(false);
    }
  }, []);

  // Look for updates when the app comes back to the foreground.
  useEffect(() => {
    if (!registered) return;
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > AUTO_CHECK_MS) {
        last = Date.now();
        void check();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [registered, check]);

  /**
   * Hand over to the downloaded version and reload into it. Reloads as soon
   * as the new version is active (whichever signal comes first), with a
   * fallback, because on iPhone the page isn't always told that control
   * changed; after the reload the new version is the one that answers.
   */
  const apply = useCallback(async () => {
    setApplying(true);
    let done = false;
    const reload = () => {
      if (done) return;
      done = true;
      window.location.reload();
    };
    try {
      const r = reg.current ?? (await navigator.serviceWorker?.getRegistration());
      const next = r?.waiting;
      if (!next) return reload(); // already active (or nothing waiting): a reload picks up the newest version
      navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true });
      next.addEventListener('statechange', () => {
        if (next.state === 'activated') reload();
      });
      next.postMessage({ type: 'SKIP_WAITING' });
      window.setTimeout(reload, 4_000);
    } catch {
      reload();
    }
  }, []);

  const ready = needRefresh || waiting;
  const value = useMemo<Updates>(() => ({
    supported, ready, checking, applying, lastChecked, check, dismissed, apply,
    dismiss: () => setDismissed(true),
  }), [supported, ready, checking, applying, lastChecked, check, dismissed, apply]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
