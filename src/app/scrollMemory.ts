/**
 * Where each screen was scrolled to, kept while the app is open, so leaving a
 * screen and coming back puts you where you were instead of at the top.
 *
 * A screen starts at the top when you open it fresh from a list (an account's
 * page). Coming back with the browser's Back, or to a tab or a list, restores.
 */
const DETAIL = /^\/accounts\/[^/]+$/;

export function shouldRestore(pathname: string, navigationType: 'POP' | 'PUSH' | 'REPLACE'): boolean {
  return navigationType === 'POP' || !DETAIL.test(pathname);
}

/** The route in a hash such as "#/budget?x=1", without the query. */
export function pathOfHash(hash: string): string {
  const p = hash.replace(/^#/, '').split('?')[0] ?? '';
  return p.startsWith('/') ? p : `/${p}`;
}

export class ScrollMemory {
  private readonly map = new Map<string, number>();
  /** The screen whose position is being tracked. Scroll events for any other path are ignored. */
  private settled: string | null = null;

  /** A scroll event on the screen the address bar now shows. */
  record(path: string, y: number): void {
    if (path !== this.settled) return; // the old screen's content just swapped out: not a real scroll
    this.map.set(path, Math.max(0, Math.round(y)));
  }

  get(path: string): number {
    return this.map.get(path) ?? 0;
  }

  /** Called once the new screen is in place and its position has been applied. */
  settle(path: string): void {
    this.settled = path;
  }

  /** A different screen is being shown: stop recording until it has been put in place. */
  unsettle(): void {
    this.settled = null;
  }

  forget(path: string): void {
    this.map.delete(path);
  }
}
