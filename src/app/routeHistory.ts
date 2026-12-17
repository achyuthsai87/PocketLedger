import { createContext, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router';

type Entry = { key: string; path: string };
export const PreviousRoute = createContext<{ current: string | undefined } | null>(null);

/** Only trust routes observed in this app instance. Keep forward entries until a new push. */
export function usePreviousRoute() {
  const { key, pathname } = useLocation();
  const action = useNavigationType();
  const entries = useRef<Entry[]>([]);
  const index = useRef(-1);
  const previous = useRef<string | undefined>(undefined);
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
    previous.current = stack[index.current - 1]?.path;
  }, [key, pathname, action]);
  return previous;
}
