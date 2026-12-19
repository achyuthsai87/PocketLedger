import { startTransition, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Router, UNSAFE_createHashHistory as createHashHistory, type Location, type NavigationType } from 'react-router';

import { arrowBackRecent } from './routeHistory';
import { isBackState, TAB_PATHS } from './scrollMemory';

type State = { action: NavigationType; location: Location };
type Direction = 'forward' | 'back';

const sectionOf = (search: string) => new URLSearchParams(search).get('section');

/** Which way a route change moves, like a UINavigationController push or pop. Undefined means no slide. */
export function pushDirection(from: Location, to: Location, action: `${NavigationType}`): Direction | undefined {
  const samePage = from.pathname === to.pathname && sectionOf(from.search) === sectionOf(to.search);
  if (samePage) return;
  if (action === 'REPLACE') return isBackState(to.state) ? 'back' : undefined;
  // The iPhone edge swipe and the browser's Back already animate. Only the app's own arrow slides.
  if (action === 'POP') return arrowBackRecent() ? 'back' : undefined;
  // Tabs switch in place, as in a tab bar.
  if (TAB_PATHS.includes(to.pathname)) return;
  return 'forward';
}

function canSlide() {
  if (typeof document === 'undefined' || !('startViewTransition' in document)) return false;
  if (document.documentElement.dataset.motion === 'reduce') return false;
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * HashRouter that slides whole screens. The old screen stays on screen while the new one arrives,
 * which the page-level animation in RouteTracker cannot do, since the old page is already gone.
 */
export function PushRouter({ children }: { children: ReactNode }) {
  const [h] = useState(() => createHashHistory({ window, v5Compat: true }));
  const [state, setState] = useState<State>(() => ({ action: h.action, location: h.location }));
  const current = useRef(state.location);
  const committed = useRef<(() => void) | null>(null);
  // The new screen is on the page: the transition can take its picture and start sliding.
  useLayoutEffect(() => { committed.current?.(); committed.current = null; }, [state]);

  useLayoutEffect(() => h.listen(({ action, location }) => {
    const next = { action, location };
    const dir = pushDirection(current.current, location, action);
    current.current = location;
    const root = document.documentElement;
    if (!dir || !canSlide()) {
      startTransition(() => setState(next));
      return;
    }
    root.dataset.vt = dir;
    try {
      // A transition render, as HashRouter does, so a screen that is still loading never flashes its
      // placeholder; the slide waits for the finished screen instead.
      const t = document.startViewTransition(() => new Promise<void>(resolve => {
        committed.current?.();
        committed.current = resolve;
        startTransition(() => setState(next));
      }));
      t.finished.finally(() => { if (root.dataset.vt === dir) delete root.dataset.vt; });
    } catch {
      delete root.dataset.vt;
      startTransition(() => setState(next));
    }
  }), [h]);

  return (
    <Router location={state.location} navigationType={state.action} navigator={h}>
      {children}
    </Router>
  );
}
