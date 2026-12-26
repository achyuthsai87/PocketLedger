/** Every visited route keeps its position for this session, including direct re-entry. */
export const TAB_PATHS: readonly string[] = ['/', '/transactions', '/analytics', '/budget', '/more'];

/** Marks a link as a Back arrow, so the screen it returns to is restored. */
export const BACK_STATE = { back: true } as const;
export const isBackState = (state: unknown): boolean => !!state && typeof state === 'object' && (state as { back?: unknown }).back === true;

/** The route in a hash such as "#/budget?x=1", without the query. */
export function pathOfHash(hash: string): string {
  const p = hash.replace(/^#/, '').split('?')[0] ?? '';
  return p.startsWith('/') ? p : `/${p}`;
}

// Read the outgoing scrollport synchronously, before a pending scroll event
// can be overtaken by navigation or a Budget/Analytics section switch.
export function captureScrollPosition() {
  document.getElementById('main')?.dispatchEvent(new Event('pl-before-route'));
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

  positions() {
    return [...this.map];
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
