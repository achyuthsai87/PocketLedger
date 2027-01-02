import { flushSync } from 'react-dom';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Router, UNSAFE_createHashHistory as createHashHistory, type Location, NavigationType } from 'react-router';

import { arrowBackRecent } from './routeHistory';
import { captureScrollPosition, isBackState, TAB_PATHS } from './scrollMemory';

type State = { action: NavigationType; location: Location };
type Direction = 'forward' | 'back';

export const inYou = (loc: Location) => loc.pathname === '/more' ||
  !!(loc.state?.fromYou || loc.state?.insideYou);

const sectionOf = (search: string) => new URLSearchParams(search).get('section');

/** Which way a route change moves, like a UINavigationController push or pop. Undefined means no slide. */
export function pushDirection(from: Location, to: Location, action: `${NavigationType}`): Direction | undefined {
  const samePage = from.pathname === to.pathname && sectionOf(from.search) === sectionOf(to.search);
  if (samePage) return;
  if (action === 'REPLACE') return isBackState(to.state) ? 'back' : undefined;
  // The iPhone edge swipe and the browser's Back already animate. Only the app's own arrow slides.
  if (action === 'POP') return arrowBackRecent() ? 'back' : undefined;
  // Tabs switch in place, as in a tab bar.
  if (TAB_PATHS.includes(to.pathname)) return;
  return 'forward';
}

// WebKit can block the main thread for seconds taking a full-window view
// transition snapshot. Keep the route change synchronous with the tap instead.
// Only the outgoing pixels need a stand-in. Never mount a second React tree,
// duplicate a password field, or copy a ledger-sized list to animate a page.
function outgoingLayer() {
  const panel = document.querySelector<HTMLElement>('[data-full-screen] > [role=dialog]');
  const source = panel ?? document.getElementById('main');
  if (!source || source.querySelector('input[type=password]')) return;
  // A card's empty interest calculator has no input to expose in the outgoing frame.
  // Keep skipping snapshots for filled fields and all other private controls.
  for (const input of source.querySelectorAll<HTMLInputElement>('input[autocomplete=off]')) {
    if (!input.matches('.account-screen input[data-money-input=true]') || input.value || input.defaultValue) return;
  }
  const walker = document.createTreeWalker(source, NodeFilter.SHOW_ELEMENT);
  for (let count = 0; walker.nextNode(); count++) if (count >= 1200) return;
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.dataset.outgoing = panel ? 'sheet' : 'page';
  const copy = source.cloneNode(true) as HTMLElement;
  // The shell catches touches over the departing page so they cannot hit a
  // control underneath. Its contents cannot accept focus or submit anything.
  copy.inert = true;
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
  copy.querySelectorAll('[name], [autofocus], [form]').forEach(el => {
    el.removeAttribute('name');
    el.removeAttribute('autofocus');
    el.removeAttribute('form');
  });
  if (panel) {
    // Match the full-screen sheet's geometry and safe area. Without the
    // viewport selector it shrinks to 92% and paints a large drop shadow.
    layer.dataset.sheetViewport = '';
    layer.dataset.fullScreen = '';
  } else copy.classList.add('outgoing-page');
  layer.append(copy);
  const scroll = panel ? panel.querySelector('.overflow-y-auto') : source;
  const scrollTop = scroll?.scrollTop ?? 0;
  const left = source.getBoundingClientRect().left;
  layer.style.left = left + 'px';
  document.body.append(layer);
  const scroller = panel ? copy.querySelector('.overflow-y-auto') : copy;
  if (scroller) scroller.scrollTop = scrollTop;
  return layer;
}

/** Route state never waits on an animation callback. A later tap can cancel
 * the presentation without replaying an old navigation or blocking the dock. */
export function PushRouter({ children }: { children: ReactNode }) {
  const [h] = useState(() => createHashHistory({ window, v5Compat: true }));
  const [state, setState] = useState<State>(() => ({ action: h.action, location: h.location }));
  const current = useRef(state.location);
  const outgoing = useRef<HTMLElement | undefined>(undefined);
  const cancel = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const root = document.documentElement;
    const unlisten = h.listen(({ action, location }) => {
      // A menu's temporary history entry represents a new screen in the route trail.
      if (action === 'REPLACE' && location.state?.replacesMenu) action = NavigationType.Push;
      captureScrollPosition();
      const returningToYou = action === 'POP' && current.current.state?.youParent === location.key;
      const returningToSettings = action === 'POP' && current.current.pathname === '/settings' &&
        location.pathname === '/settings' && current.current.search !== location.search;
      const dir = pushDirection(current.current, location, action);
      // Preserve the route's origin through nested links, replacements and
      // reloads. Only the first child uses fromYou for its Back button label.
      if (action !== 'POP' && inYou(current.current) && !TAB_PATHS.includes(location.pathname) && !inYou(location)) {
        location = { ...location, state: { ...location.state, insideYou: true } };
        history.replaceState({ ...history.state, usr: location.state }, '');
      }
      current.current = location;
      cancel.current();
      if (dir && root.dataset.motion !== 'reduce' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        const layer = outgoingLayer();
        if (layer) {
          root.dataset.vt = dir;
          outgoing.current = layer;
          cancel.current = () => {
            layer.remove();
            outgoing.current = undefined;
            delete root.dataset.vt;
          };
        }
      }
      // Commit the restored panel before WebKit can paint the underlying
      // tab between the native Back snapshot and the React layout effects.
      if (returningToYou || returningToSettings) flushSync(() => setState({ action, location }));
      else setState({ action, location });
    });
    return () => { unlisten(); cancel.current(); };
  }, [h]);

  useLayoutEffect(() => {
    const layer = outgoing.current;
    if (!layer) return;
    const back = document.documentElement.dataset.vt === 'back';
    const main = document.getElementById('main');
    const incoming = (back && document.querySelector<HTMLElement>('[data-full-screen]:not([data-outgoing])')) ||
      (window.matchMedia('(min-width: 1024px)').matches ? main : main?.parentElement);
    if (!incoming?.animate) { cancel.current(); return; }
    const clear = cancel.current;
    const options = { duration: 470, easing: 'cubic-bezier(.3,.64,.24,1)', fill: 'both' } as const;
    const right = { transform: 'translateX(100%)' };
    const left = { transform: 'translateX(-28%)' };
    const center = { transform: 'translateX(0)' };
    const enter = incoming.animate([back ? left : right, center], options);
    const exit = layer.animate([center, back ? right : left], options);
    const finish = () => {
      if (outgoing.current !== layer) return;
      clear();
      enter.cancel();
      exit.cancel();
      cancel.current = () => {};
    };
    cancel.current = finish;
    exit.onfinish = finish;
    exit.oncancel = finish;
  }, [state]);

  return (
    <Router location={state.location} navigationType={state.action} navigator={h}>
      {children}
    </Router>
  );
}
