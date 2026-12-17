import { createContext, useLayoutEffect, useRef, type RefObject } from 'react';
import { useLocation, useNavigationType } from 'react-router';

type Entry = { key: string; path: string };
export const PreviousRoute = createContext<{ current: string | undefined } | null>(null);

/**
 * Only trust routes observed in this app instance. Keep forward entries until a new push.
 * Render this before the routes: its layout effect then runs before theirs, so a screen's
 * Back button reads the route it actually came from on its first commit.
 */
export function RouteTracker({ previousRef }: { previousRef: RefObject<string | undefined> }) {
  const { key, pathname } = useLocation();
  const action = useNavigationType();
  const entries = useRef<Entry[]>([]);
  const index = useRef(-1);
  useLayoutEffect(() => {
    const stack = entries.current;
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
    previousRef.current = stack[index.current - 1]?.path;
  }, [key, pathname, action, previousRef]);
  return null;
}
