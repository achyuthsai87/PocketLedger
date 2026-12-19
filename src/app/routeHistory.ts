import { createContext, useLayoutEffect, useRef, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router';

import { isBackState, TAB_PATHS } from './scrollMemory';

type Entry = { key: string; path: string };
/** When the in-app Back arrow was last tapped. Any other Back (the iPhone edge swipe, the browser's
 * Back) has already been animated by the system, so the app must not slide the page a second time. */
let arrowBackAt = -Infinity;
export function markArrowBack() { arrowBackAt = performance.now(); }
export const arrowBackRecent = () => performance.now() - arrowBackAt <= 1000;

export type RouteTrail = { previous?: string; tabDistance: number; markClosing: () => void };
export const PreviousRoute = createContext<RefObject<RouteTrail> | null>(null);

/**
 * Only trust routes observed in this app instance. Keep forward entries until a new push.
 * Render this before the routes: its layout effect then runs before theirs, so a screen's
 * Back button reads the route it actually came from on its first commit.
 */
export function RouteTracker({ previousRef }: { previousRef: RefObject<RouteTrail> }) {
  const { key, pathname, state } = useLocation();
  const action = useNavigationType();
  const entries = useRef<Entry[]>([]);
  const index = useRef(-1);
  useLayoutEffect(() => {
    // Consume the arrow once. A system swipe immediately afterward is a
    // separate gesture and already has its own animation.
    const systemBack = action === 'POP' && !arrowBackRecent();
    arrowBackAt = -Infinity;
    const stack = entries.current;
    const before = index.current;
    const source = stack[before];
    const entry = { key, path: pathname };
    if (action === 'PUSH') {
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
    previousRef.current.previous = stack[index.current - 1]?.path;
    // Close only traverses entries observed in this session, never an external page.
    let tab = index.current;
    while (tab >= 0 && !TAB_PATHS.includes(stack[tab]!.path)) tab--;
    previousRef.current.tabDistance = tab < 0 ? 0 : index.current - tab;

    // Set direction before paint. Browser Forward is a POP too.
    const main = document.getElementById('main');
    if (!main || source?.path === pathname) return;
    // A view transition already slides the whole screen, old and new together.
    if (document.documentElement.dataset.vt) { delete main.dataset.travel; return; }
    const back = isBackState(state) || (action === 'POP' && index.current < before);
    if (systemBack) { delete main.dataset.travel; return; }
    if (!source || (TAB_PATHS.includes(pathname) && !back)) delete main.dataset.travel;
    else {
      main.dataset.travel = back ? 'back' : 'forward';
      // Move the scrollport itself. Translating its children increases scrollWidth in WebKit.
      if (document.documentElement.dataset.motion === 'reduce' ||
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
      const slide = main.animate?.([
        { transform: back ? 'translateX(-28%)' : 'translateX(28%)' },
        { transform: 'none' },
      ], { duration: 390, easing: 'cubic-bezier(.3,.64,.24,1)' });
      return () => slide?.cancel();
    }
  }, [key, pathname, action, previousRef, state]);
  return null;
}
