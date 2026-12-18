import { createContext, useLayoutEffect, useRef, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router';

import { isBackState, TAB_PATHS } from './scrollMemory';

type Entry = { key: string; path: string };
export const PreviousRoute = createContext<{ current: string | undefined } | null>(null);

/**
 * Only trust routes observed in this app instance. Keep forward entries until a new push.
 * Render this before the routes: its layout effect then runs before theirs, so a screen's
 * Back button reads the route it actually came from on its first commit.
 */
export function RouteTracker({ previousRef }: { previousRef: RefObject<string | undefined> }) {
  const { key, pathname, state } = useLocation();
  const action = useNavigationType();
  const entries = useRef<Entry[]>([]);
  const index = useRef(-1);
  useLayoutEffect(() => {
    const stack = entries.current;
    const before = index.current;
    const source = stack[before];
    const entry = { key, path: pathname };
    // A screen opened from the You sheet replaces the sheet's history slot: it is still a step forward.
    const fromYou = action === 'REPLACE' && !!(state as { fromYou?: boolean } | null)?.fromYou;
    if (action === 'PUSH' || fromYou) {
      stack.splice(++index.current, Infinity, entry);
    } else if (action === 'REPLACE' && index.current >= 0) {
      stack[index.current] = entry;
    } else {
      // Direct hashes can share the router's "default" key. Never guess their parent.
      index.current = key === 'default' ? -1 : stack.findIndex(e => e.key === key && e.path === pathname);
      if (index.current < 0) {
        stack.splice(0, Infinity, entry);
        index.current = 0;
      }
    }
    previousRef.current = stack[index.current - 1]?.path;

    // Set direction before paint. Browser Forward is a POP too.
    const main = document.getElementById('main');
    if (!main || source?.path === pathname) return;
    const back = isBackState(state) || (action === 'POP' && index.current < before);
    if (!source || (TAB_PATHS.includes(pathname) && !back)) delete main.dataset.travel;
    else {
      main.dataset.travel = back ? 'back' : 'forward';
      // Move the scrollport itself. Translating its children increases scrollWidth in WebKit.
      if (document.documentElement.dataset.motion === 'reduce' ||
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      const slide = main.animate?.([
        { transform: back ? 'translateX(-28%)' : 'translateX(28%)' },
        { transform: 'none' },
      ], { duration: 280, easing: 'cubic-bezier(.2,.72,.24,1)' });
      return () => slide?.cancel();
    }
  }, [key, pathname, action, previousRef, state]);
  return null;
}
