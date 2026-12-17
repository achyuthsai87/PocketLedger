import { useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

// Form states contain only plain fields and arrays. Capture defaults after initialization.
export function useDirty(value: unknown) {
  const snapshot = JSON.stringify(value);
  const [initial] = useState(snapshot);
  return initial !== snapshot;
}

type Layer = { panel: HTMLElement; dirty: boolean; busy: boolean };
const layers: Layer[] = [];
let revision = 0;
// Reload permission covers only the draft the user actually approved.
export const draftRevision = () => revision;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(fn => fn());
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
export const useLayerCount = () => useSyncExternalStore(subscribe, () => layers.length);
export const anyDirty = () => layers.some(l => l.dirty);
export const anyBusy = () => layers.some(l => l.busy);

const locked = new Set<HTMLElement>();
function syncBackground() {
  for (const el of locked) el.removeAttribute('inert');
  locked.clear();
  const top = layers.at(-1);
  if (top) {
    const targets = document.querySelectorAll<HTMLElement>('#main, nav[aria-label="Main"], [data-add], [data-overlay]');
    for (const el of targets) {
      if (!el.contains(top.panel) && !el.hasAttribute('inert')) {
        el.setAttribute('inert', '');
        locked.add(el);
      }
    }
  }
  notify();
}

export function useModalLayer(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void, dirty = false, busy = false) {
  const dismiss = useRef(close);
  useLayoutEffect(() => { dismiss.current = close; });
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return;
    const trigger = document.activeElement;
    const layer = { panel, dirty: false, busy: false };
    layers.push(layer);
    syncBackground();
    const focus = (el: HTMLElement) => el.focus({ preventScroll: true });
    if (!panel.contains(document.activeElement)) focus(panel.querySelector<HTMLElement>('[data-initial]') ?? panel);
    const edited = () => { revision++; };
    panel.addEventListener('input', edited);
    panel.addEventListener('click', edited);
    const onKey = (event: KeyboardEvent) => {
      if (layers.at(-1) !== layer || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!event.repeat) dismiss.current();
      }
      if (event.key !== 'Tab') return;
      const controls = [...panel.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary, [tabindex]')]
        .filter(el => el.tabIndex >= 0 && !el.matches(':disabled, [type=hidden]') && !el.closest('[hidden], [inert]') &&
          (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true })));
      const first = controls[0], last = controls.at(-1);
      const current = document.activeElement;
      if (!first || !last || !controls.some(el => el === current) || current === (event.shiftKey ? first : last)) {
        event.preventDefault();
        focus((event.shiftKey ? last : first) ?? panel);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      panel.removeEventListener('input', edited);
      panel.removeEventListener('click', edited);
      document.removeEventListener('keydown', onKey);
      const wasTop = layers.at(-1) === layer;
      layers.splice(layers.indexOf(layer), 1);
      syncBackground();
      if (wasTop && trigger instanceof HTMLElement && trigger.isConnected && !trigger.closest('[inert]')) focus(trigger);
    };
  }, [open, ref]);
  useLayoutEffect(() => {
    const layer = layers.find(l => l.panel === ref.current);
    if (layer) {
      if (dirty !== layer.dirty) revision++;
      Object.assign(layer, { dirty, busy });
    }
  }, [open, ref, dirty, busy]);
}
