import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Router, UNSAFE_createHashHistory as createHashHistory, type Location, NavigationType } from 'react-router';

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
  useLayoutEffect(() => {
    const root = document.documentElement;
    let revision = 0;
    let running: ViewTransition | undefined;
    let timer: number | undefined;

    function interrupt() {
      ++revision;
      window.clearTimeout(timer);
      running?.skipTransition();
      running = undefined;
      delete root.dataset.vt;
    }

    const unlisten = h.listen(({ action, location }) => {
      // A menu's history slot is internal. Replacing it adds a new *screen*
      // to the route trail and keeps its actual parent for the Back arrow.
      if (action === 'REPLACE' && location.state?.replacesMenu) action = NavigationType.Push;
      const next = { action, location };
      const dir = pushDirection(current.current, location, action);
      current.current = location;
      // Even an unanimated tab change or system Back supersedes pending
      // snapshots. A skipped transition still invokes its update callback.
      interrupt();
      if (!dir || !canSlide()) {
        setState(next);
        return;
      }

      root.dataset.vt = dir;
      const id = revision;
      let committed = false;
      const commit = () => {
        if (id !== revision || committed) return;
        committed = true;
        flushSync(() => setState(next));
      };
      const finish = () => {
        if (id !== revision) return;
        window.clearTimeout(timer);
        running = undefined;
        delete root.dataset.vt;
        commit();
      };
      try {
        const transition = document.startViewTransition(commit);
        running = transition;
        // Bound snapshot preparation, never the slide itself. Slow captures
        // fall back to the live screen rather than blocking input for seconds.
        timer = window.setTimeout(() => {
          if (revision !== id) return;
          transition.skipTransition();
          finish();
        }, 180);
        transition.ready.then(() => {
          if (revision === id) window.clearTimeout(timer);
        }, finish);
        transition.finished.then(finish, finish);
      } catch {
        finish();
      }
    });
    return () => { unlisten(); interrupt(); };
  }, [h]);

  return (
    <Router location={state.location} navigationType={state.action} navigator={h}>
      {children}
    </Router>
  );
}
