import { useLayoutEffect } from 'react';

export function isEditor(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  return !el.readOnly && !el.disabled && el.inputMode !== 'none' &&
    (el instanceof HTMLTextAreaElement || ['text','search','tel','url','email','password','number'].includes(el.type));
}

// Only scroll the active form. Scrolling the window can move the page behind a sheet on iOS.
export function useFormViewport() {
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    let frame = 0;
    let anchorFrame = 0;
    let observer: ResizeObserver | undefined;
    let page: HTMLElement | null = null;
    const clearPage = () => {
      page?.style.removeProperty('max-height');
      page = null;
    };
    const reveal = () => {
      const field = document.activeElement;
      if (!isEditor(field) || field.closest('[inert]')) return;
      const body = field.closest<HTMLElement>('[data-sheet-body], #main');
      if (!body) return;
      const top = vv?.offsetTop ?? 0;
      const bottom = top + (vv?.height ?? window.innerHeight);
      if (body.id === 'main') {
        page = body;
        const room = bottom - body.getBoundingClientRect().top;
        body.style.maxHeight = room > 0 && room < window.innerHeight ? room + 'px' : '';
      }
      const bounds = body.getBoundingClientRect();
      const notes = field.closest('.entry-notes');
      const rect = (notes?.querySelector('.entry-editor') ?? field).getBoundingClientRect();
      const min = Math.max(bounds.top, top) + 16;
      const max = Math.min(bounds.bottom, bottom) - 20;
      if (max <= min || !rect.height) return;
      // Keep the next action above the sticky footer if both controls fit.
      const next = notes?.nextElementSibling;
      const end = next?.matches('.entry-more') ? next.getBoundingClientRect().bottom : rect.bottom;
      const target = end - rect.top <= max - min ? end : rect.bottom;
      if (rect.top < min) body.scrollTop += rect.top - min;
      else if (target > max) body.scrollTop += Math.min(target - max, rect.top - min);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reveal);
    };
    const focus = (event: FocusEvent) => {
      observer?.disconnect();
      const field = event.type === 'focusout' ? event.relatedTarget : document.activeElement;
      if (page && (!(field instanceof Element) || !isEditor(field) || !page.contains(field))) clearPage();
      if (!(field instanceof Element)) return;
      if (!isEditor(field)) return;
      const body = field.closest('[data-sheet-body], #main');
      if (!body) return;
      // ResizeObserver runs after the sheet has applied the new keyboard bounds.
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(schedule);
        observer.observe(body);
      }
      schedule();
    };
    const anchor = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return;
      const body = target.closest<HTMLElement>('[data-sheet-body], #main');
      if (!body) return;
      const row = target.closest('label') ?? target;
      const before = row.getBoundingClientRect().top;
      cancelAnimationFrame(anchorFrame);
      anchorFrame = requestAnimationFrame(() => {
        if (!row.isConnected || body.closest('[inert]') || isEditor(document.activeElement)) return;
        const delta = row.getBoundingClientRect().top - before;
        if (Math.abs(delta) > 1) body.scrollTop += delta;
      });
    };
    document.addEventListener('click', anchor, true);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', focus);
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(anchorFrame);
      observer?.disconnect();
      clearPage();
      document.removeEventListener('click', anchor, true);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', focus);
      vv?.removeEventListener('resize', schedule);
      vv?.removeEventListener('scroll', schedule);
    };
  }, []);
}
