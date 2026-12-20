/**
 * Diagnostic log, off unless turned on under Settings → App updates. It records what the app does
 * on this device (taps, history and route changes, sheets, slow frames, the pull-down gesture,
 * errors) so a problem seen only on a real phone can be read back as text. The detectors in
 * traceWatch.ts flag what a person sees go wrong: jumps, blinks, flashes, lost scroll places and taps
 * that do nothing. Nothing leaves the
 * device unless you copy or share the log yourself, and no money amounts, names or notes are kept:
 * a tap records only the label of what was tapped.
 */

import { installWatchers, noteEvent, slowContext } from './traceWatch';

const KEY = 'pl-trace';
const LOG_KEY = 'pl-trace-log';
const MAX = 4000;

type Line = string;
let on = false;
let lines: Line[] = [];
let t0 = 0;
let saveTimer = 0;
const listeners = new Set<() => void>();

function stamp() {
  return (performance.now() - t0).toFixed(0).padStart(7);
}

function save() {
  if (saveTimer) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = 0;
    try { localStorage.setItem(LOG_KEY, JSON.stringify(lines)); } catch { /* storage full: keep in memory */ }
  }, 400);
}

let notifyTimer = 0;
/** Tell the log's readers after the current event, never inside it. A tap on the log's own switch
 * is itself logged: redrawing during that tap put the switch back before its change arrived, so it
 * could never be turned off. */
function notifyLater() {
  if (notifyTimer) return;
  notifyTimer = window.setTimeout(() => { notifyTimer = 0; for (const l of listeners) l(); }, 0);
}

/** Add a line to the log while recording. Cheap no-op otherwise. */
export function trace(kind: string, detail = '') {
  if (!on) return;
  lines.push(`${stamp()} ${kind.padEnd(10)} ${detail}`);
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  save();
  notifyLater();
  noteEvent(kind, detail);
}

export const tracing = () => on;
export const traceLines = () => lines;
export function onTrace(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

export function clearTrace() {
  lines = [];
  try { localStorage.removeItem(LOG_KEY); } catch { /* ignore */ }
  if (on) header();
  for (const l of listeners) l();
}

export function setTracing(value: boolean) {
  try {
    if (value) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch { /* ignore */ }
  if (value && !on) start();
  if (!value) { on = false; installWatchers(trace, false); }
  for (const l of listeners) l();
}

/** The log as plain text, with the device details that matter for reading it. */
export function traceText() {
  return lines.join('\n');
}

const where = () => {
  const layer = (history.state as { pocketLedgerLayer?: number } | null)?.pocketLedgerLayer;
  return `${location.hash || '#/'}${layer ? ` [layer ${layer}]` : ''} len=${history.length}`;
};

function label(el: Element | null): string {
  const target = el?.closest('a,button,[role=button],[role=radio],[role=switch],[role=tab],input,label,[data-context-menu]');
  if (!target) return el ? `<${el.tagName.toLowerCase()}>` : '?';
  const text = target.getAttribute('aria-label') || (target as HTMLElement).innerText || target.getAttribute('href') || '';
  // Labels only, cut short: never a full row of amounts.
  const clean = text.replace(/\s+/g, ' ').replace(/[-−+]?[$€£₹¥]\s?[\d.,]+/g, '#').trim().slice(0, 40);
  return `${target.tagName.toLowerCase()} "${clean}"`;
}

function header() {
  const standalone = (navigator as { standalone?: boolean }).standalone || matchMedia('(display-mode: standalone)').matches;
  lines.push(`PocketLedger ${__APP_VERSION__} (${__BUILD_ID__}) · ${new Date().toISOString()}`);
  lines.push(`${navigator.userAgent}`);
  lines.push(`screen ${screen.width}x${screen.height} @${devicePixelRatio} · viewport ${innerWidth}x${innerHeight} · ${standalone ? 'installed app' : 'browser tab'} · iOS 100vh fix ${document.documentElement.hasAttribute('data-ios-app') ? 'on' : 'off'}`);
  lines.push(`motion ${document.documentElement.dataset.motion ?? 'system'} · theme ${document.documentElement.dataset.theme ?? '?'}`);
  lines.push(geometry());
  lines.push('   ms   kind       detail');
}

/** Where the app and its tab bar actually sit, for layout problems seen only on a phone. */
export function geometry() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)';
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const safe = `${parseFloat(cs.paddingTop)}/${parseFloat(cs.paddingBottom)}`;
  probe.style.cssText = 'position:fixed;visibility:hidden;top:0;height:100vh';
  const vh = Math.round(probe.getBoundingClientRect().height);
  probe.remove();
  const root = document.documentElement;
  const dock = document.querySelector('nav.dock')?.getBoundingClientRect();
  const app = document.getElementById('root')?.getBoundingClientRect();
  const vv = window.visualViewport;
  return `geometry · theme ${root.dataset.theme} · screen ${screen.height} · inner ${innerHeight} · client ${root.clientHeight} · visual ${vv ? Math.round(vv.height) + '@' + Math.round(vv.offsetTop) : '?'}`
    + ` · safe top/bottom ${safe} · 100vh ${vh}`
    + ` · app ${app ? Math.round(app.top) + '..' + Math.round(app.bottom) : '?'} · dock ${dock ? Math.round(dock.top) + '..' + Math.round(dock.bottom) : 'none'}`;
}

// Safari has no long-task API, so slow frames are found from the gaps between frames.
let hooked = false;
let framing = false;
let last = 0;
function frame(now: number) {
  if (!on) { framing = false; return; }
  const gap = now - last;
  last = now;
  if (gap > 50 && document.visibilityState === 'visible') trace('SLOW', `frame took ${gap.toFixed(0)}ms${slowContext()}`);
  requestAnimationFrame(frame);
}
function hook() {
  if (!framing) { framing = true; last = performance.now(); requestAnimationFrame(frame); }
  if (hooked) return;
  hooked = true;
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  const go = history.go.bind(history);
  history.pushState = (data, unused, url) => { push(data, unused, url); trace('push', where()); };
  history.replaceState = (data, unused, url) => { replace(data, unused, url); trace('replace', where()); };
  history.go = (delta) => { trace('go', `${delta} from ${where()}`); go(delta); };
  history.back = () => { trace('go', `-1 (back) from ${where()}`); go(-1); };
  addEventListener('popstate', () => trace('popstate', where()), true);
  addEventListener('pointerdown', (e) => trace('press', label(e.target as Element)), true);
  addEventListener('click', (e) => {
    const what = label(e.target as Element);
    trace('tap', what);
    // Time until the screen has drawn after the tap (two frames: React's commit, then the paint).
    const t = performance.now();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const ms = performance.now() - t;
      if (ms > 120) trace('SLOW-TAP', `${what} took ${ms.toFixed(0)}ms to draw`);
    }));
  }, true);
  for (const level of ['error', 'warn'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      trace(level === 'error' ? 'CONSOLE-ERR' : 'console-warn', args.map(a => a instanceof Error ? `${a.name}: ${a.message}` : String(a)).join(' ').replace(/\s+/g, ' ').slice(0, 300));
      original(...args);
    };
  }
  addEventListener('error', (e) => trace('ERROR', `${e.message} @${e.filename?.split('/').pop()}:${e.lineno}`));
  addEventListener('unhandledrejection', (e) => trace('ERROR', `promise: ${String((e.reason as Error)?.message ?? e.reason).slice(0, 200)}`));
  document.addEventListener('visibilitychange', () => trace('visible', document.visibilityState));
  let resized = 0;
  addEventListener('resize', () => { clearTimeout(resized); resized = window.setTimeout(() => trace('geometry', `resize: ${geometry()}`), 300); });
}

function start() {
  on = true;
  t0 = performance.now();
  try {
    const saved = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]') as unknown;
    if (Array.isArray(saved) && saved.every(s => typeof s === 'string')) lines = saved;
  } catch { /* ignore */ }
  lines.push('');
  header();
  hook();
  installWatchers(trace, true);
}

/** Called once at startup: resume recording if it was on (it survives the app being reopened). */
export function initTrace() {
  try { if (localStorage.getItem(KEY) === '1') start(); } catch { /* ignore */ }
}

/** Record where an element is on each of the next frames (for animations seen only on a phone). */
export function traceFrames(kind: string, el: Element | null, frames = 30) {
  if (!on || !el) return;
  const tops: string[] = [];
  let n = 0;
  const step = () => {
    if (!el.isConnected) { tops.push('gone'); trace(kind, tops.join(' ')); return; }
    const r = el.getBoundingClientRect();
    tops.push(Math.round(r.left) ? `${Math.round(r.top)},x${Math.round(r.left)}` : String(Math.round(r.top)));
    if (++n < frames) requestAnimationFrame(step);
    else trace(kind, tops.join(' '));
  };
  requestAnimationFrame(step);
}
