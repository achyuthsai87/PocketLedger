import { useLayoutEffect, useRef } from 'react';
import { trace } from './trace';

type Layer = { close: () => void; guarded: boolean };
const stack: Layer[] = [];
let active = false;
let expected: number | null = null;
let route = '';
let depth = 0;

// Only depth is stored. Keep the router's existing key, state and URL intact.
function marker() {
  const value = history.state?.pocketLedgerLayer;
  return Number.isSafeInteger(value) && value > 0 ? value as number : 0;
}

// Run after the entire React commit. A detail replaced by Edit or Copy in
// that commit inherits its slot without an asynchronous Back racing the form.
function reconcile() {
  if (!active || expected !== null) return;
  if (!depth || route !== location.href) {
    route = location.href;
    depth = marker();
  }
  if (depth > stack.length) {
    // Serialize programmatic traversals. A new picker may open before this POP.
    expected = stack.length;
    trace('layers', `rewind ${depth} -> ${expected} slots`);
    history.go(expected - depth);
    return;
  }
  while (depth < stack.length) {
    history.pushState({ ...history.state, pocketLedgerLayer: depth + 1 }, '');
    depth++;
  }
}

function onPop(event: PopStateEvent) {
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

export function useBackDismiss(open: boolean, close: () => void, guarded = false) {
  const layer = useRef<Layer>({ close, guarded });
  useLayoutEffect(() => { Object.assign(layer.current, { close, guarded }); });
  useLayoutEffect(() => {
    if (!open) return;
    const item = layer.current;
    stack.push(item);
    queueMicrotask(reconcile);
    return () => {
      stack.splice(stack.indexOf(item), 1);
      queueMicrotask(reconcile);
    };
  }, [open]);
}

/** True once no layer traversal is in flight and history holds no more layer slots than open layers. */
export function layersSettled() {
  return expected === null && marker() <= stack.length;
}

/**
 * True when exactly one layer is open and the current history entry is its slot. A route opened
 * from that layer can then replace the slot instead of waiting for it to be rewound first (which
 * Safari can take seconds to do); Back still returns to the page the layer was opened on.
 */
export function soleLayerSlot() {
  return active && expected === null && stack.length === 1 && marker() === 1 && depth === 1 && route === location.href;
}

/**
 * Run `fn` once the history slots of closed layers are gone, so a route pushed from inside a sheet
 * lands after the page the sheet was opened on and Back returns there.
 */
export function afterLayersSettle(fn: () => void, maxMs = 3000) {
  // Wait for the real history step: iPhone Safari can take far longer than a few frames, and a route
  // pushed before it lands is then undone by it, sending Back somewhere else. The cap is a last resort.
  const begun = performance.now();
  const until = begun + maxMs;
  const tick = () => {
    const settled = layersSettled();
    if (settled || performance.now() >= until) {
      trace('settle', `${settled ? 'settled' : 'GAVE UP waiting'} after ${(performance.now() - begun).toFixed(0)}ms`);
      fn();
    }
    else requestAnimationFrame(tick);
  };
  // Give React a commit to remove the closed layer first.
  requestAnimationFrame(tick);
}
