import { useLayoutEffect, useRef } from 'react';
import { trace } from './trace';

type Layer = { close: () => void; guarded: boolean; historyStep: boolean };
const stack: Layer[] = [];
let active = false;
let expected: number | null = null;
let route = '';
let depth = 0;

// On touch screens Back and Forward can be native horizontal gestures.
// Only full screens belong in the navigation stack there.
function touchNavigation() {
  return document.documentElement.hasAttribute('data-ios-app') || window.matchMedia?.('(pointer: coarse)').matches;
}

let popupRoute: { index: number } | undefined;
let restoring = false;

// Only depth is stored. Keep the router's existing key, state and URL intact.
function marker() {
  const value = history.state?.pocketLedgerLayer;
  return Number.isSafeInteger(value) && value > 0 ? value as number : 0;
}

// Run after the entire React commit. A detail replaced by Edit or Copy in
// that commit inherits its slot without an asynchronous Back racing the form.
function reconcile() {
  if (!active || expected !== null) return;
  // You needs its own Back step even on a cold launch with no preceding
  // in-app URL. Ordinary touch popups still leave history untouched.
  const target = touchNavigation() ? stack.filter(layer => layer.historyStep).length : stack.length;
  if (!depth || route !== location.href) {
    route = location.href;
    depth = marker();
  }
  if (depth > target) {
    // Serialize programmatic traversals. A new picker may open before this POP.
    expected = target;
    trace('layers', `rewind ${depth} -> ${expected} slots`);
    history.go(expected - depth);
    return;
  }
  while (depth < target) {
    history.pushState({ ...history.state, pocketLedgerLayer: depth + 1 }, '');
    depth++;
  }
}

function onPop(event: PopStateEvent) {
  // A real page may still be ahead (Settings after returning to You)
  // or behind a form. Keep the router on the popup's original page.
  if (popupRoute && Number.isInteger(event.state?.idx)) {
    const delta = popupRoute.index - event.state.idx;
    if (delta || restoring) {
      event.stopImmediatePropagation();
      restoring = delta !== 0;
      if (delta) history.go(delta);
      return;
    }
  }
  const next = marker();
  if (route !== location.href || (!depth && !next)) {
    // An actual route change belongs to HashRouter.
    expected = null;
    depth = 0;
    return;
  }
  // A same-route layer traversal must not re-run router scroll restoration.
  event.stopImmediatePropagation();
  const previous = depth;
  depth = next;
  const programmatic = expected === next;
  expected = null;
  if (programmatic || next >= previous || !stack.length) {
    reconcile();
    return;
  }
  const top = stack[stack.length - 1]!;
  trace('layers', `Back closes the top layer (${stack.length} open)`);
  // A pending write or a discard decision keeps the form open. Restore its
  // slot immediately, before a confirmation gets its own Back step.
  if (top.guarded) reconcile();
  top.close();
}

export function useBackHistory() {
  useLayoutEffect(() => {
    active = true;
    window.addEventListener('popstate', onPop, true);
    queueMicrotask(reconcile);
    return () => {
      active = false;
      window.removeEventListener('popstate', onPop, true);
    };
  }, []);
}

// WebKit decides whether to navigate at touchstart. Cover both edges,
// including backdrops and nested portals, only while a popup is open.
function blockEdgeNavigation(event: TouchEvent) {
  if (!event.cancelable || event.touches?.length !== 1) return;
  const x = event.touches[0]!.clientX;
  if (x <= 20 || x >= window.innerWidth - 20) event.preventDefault();
}

export function useBackDismiss(open: boolean, close: () => void, guarded = false, historyStep = false) {
  const layer = useRef<Layer>({ close, guarded, historyStep });
  useLayoutEffect(() => { Object.assign(layer.current, { close, guarded, historyStep }); });
  useLayoutEffect(() => {
    if (!open) return;
    const item = layer.current;
    if (!stack.length) {
      if (touchNavigation() && Number.isInteger(history.state?.idx)) {
        popupRoute = { index: history.state.idx };
      }
      window.addEventListener('touchstart', blockEdgeNavigation, { capture: true, passive: false });
    }
    stack.push(item);
    queueMicrotask(reconcile);
    return () => {
      stack.splice(stack.indexOf(item), 1);
      if (!stack.length) {
        popupRoute = undefined;
        restoring = false;
        window.removeEventListener('touchstart', blockEdgeNavigation, true);
      }
      queueMicrotask(reconcile);
    };
  }, [open]);
}

/** A route opened from a menu can replace its temporary Back slot.
 * The original page is then immediately underneath the new page. */
export function menuNavigation() {
  return !touchNavigation() && marker() === 1 && expected === null && stack.length === 1
    ? { replace: true, state: { replacesMenu: true } }
    : {};
}
