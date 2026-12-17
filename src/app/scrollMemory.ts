/**
 * Where each screen was scrolled to, kept while the app is open, so leaving a
 * screen and coming back puts you where you were instead of at the top.
 *
 * A screen keeps its place when you come back to it: the five tabs, the
 * browser's Back, or the on-screen Back arrow. A screen you open by tapping
 * into it (Accounts from More, an account from the list) always starts at the top.
 */
export const TAB_PATHS: readonly string[] = ['/', '/transactions', '/analytics', '/budget', '/more'];

export function shouldRestore(pathname: string, navigationType: 'POP' | 'PUSH' | 'REPLACE', viaBackArrow = false): boolean {
  return navigationType === 'POP' || viaBackArrow || TAB_PATHS.includes(pathname);
}

/** Marks a link as a Back arrow, so the screen it returns to is restored. */
export const BACK_STATE = { back: true } as const;
export const isBackState = (state: unknown): boolean => !!state && typeof state === 'object' && (state as { back?: unknown }).back === true;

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

  tabPositions() {
    return [...this.map].filter(([key]) => TAB_PATHS.includes(key.split('#')[0]!));
  }

  get(path: string, fallback = 0): number {
    return this.map.get(path) ?? fallback;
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
