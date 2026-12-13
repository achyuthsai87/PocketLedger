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

export function UpdateProvider({ children }: { children: ReactNode }) {
  const reg = useRef<ServiceWorkerRegistration | null>(null);
  const [registered, setRegistered] = useState(false);
  const [checking, setChecking] = useState(false);
  const [lastChecked, setLastChecked] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const { needRefresh: [ready], updateServiceWorker } = useRegisterSW({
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
      setLastChecked(Date.now());
      // A newer service worker is installing or installed and waiting.
      return r.installing || r.waiting ? 'available' : 'current';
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

  const value = useMemo<Updates>(() => ({
    supported, ready, checking, lastChecked, check, dismissed,
    apply: () => updateServiceWorker(true),
    dismiss: () => setDismissed(true),
  }), [supported, ready, checking, lastChecked, check, dismissed, updateServiceWorker]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
