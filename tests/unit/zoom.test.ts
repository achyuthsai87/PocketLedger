import { beforeAll, describe, expect, it } from 'vitest';
import indexHtml from '../../index.html?raw';

const html = new DOMParser().parseFromString(indexHtml, 'text/html');
const zoomGuard = [...html.querySelectorAll('head script')].map((s) => s.textContent ?? '').find((t) => t.includes('gesturestart')) ?? '';

/** Dispatch a cancelable event (with iPhone touch fields) and report whether the page stopped it. */
const stopped = (type: string, fields: Record<string, unknown> = {}) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries(fields)) Object.defineProperty(e, k, { value: v });
  document.body.dispatchEvent(e);
  return e.defaultPrevented;
};

describe('zoom stays at 100%', () => {
  beforeAll(() => { new Function(zoomGuard)(); });

  it('the viewport asks for no zoom (most browsers honour it; iPhone also needs the guard below)', () => {
    const viewport = html.querySelector('meta[name=viewport]')?.getAttribute('content') ?? '';
    for (const part of ['initial-scale=1', 'maximum-scale=1', 'user-scalable=no', 'viewport-fit=cover']) expect(viewport).toContain(part);
  });

  it('runs before the app, as a plain script in the page head', () => {
    expect(zoomGuard).not.toBe('');
    const scripts = [...html.querySelectorAll('script')];
    expect(scripts.findIndex((s) => s.textContent?.includes('gesturestart'))).toBeLessThan(scripts.findIndex((s) => s.getAttribute('type') === 'module'));
  });

  it('pinching is stopped: iPhone’s pinch gestures and any two-finger move', () => {
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) expect(stopped(type), type).toBe(true);
    expect(stopped('touchmove', { touches: [{}, {}] })).toBe(true);
    expect(stopped('touchmove', { touches: [{}, {}, {}] })).toBe(true);
  });

  it('one-finger scrolling, taps and clicks are untouched', () => {
    expect(stopped('touchmove', { touches: [{}] })).toBe(false);
    expect(stopped('touchmove', { touches: [{}], scale: 1.02 })).toBe(false); // one finger is never a pinch
    expect(stopped('touchstart', { touches: [{}] })).toBe(false);
    expect(stopped('touchend', { touches: [] })).toBe(false);
    expect(stopped('click')).toBe(false);
  });
});
