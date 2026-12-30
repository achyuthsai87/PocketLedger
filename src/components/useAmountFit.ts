import { useLayoutEffect, useRef } from 'react';

/** Measure the actual glyphs, including currency codes, grouping and decimals.
 * The parent supplies the available width. Keep the text on one line and
 * restore the original CSS size when digits are deleted or the screen widens. */
export function useAmountFit<T extends HTMLElement>(text: string, enabled = true, reserveSign = false) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    const box = node?.parentElement;
    if (!enabled || !node || !box) return;
    let width = -1;
    function fit() {
      if (!node || !box || !box.clientWidth) return;
      width = box.clientWidth;
      node.style.removeProperty('font-size');
      const natural = node.scrollWidth;
      const sign = reserveSign ? node.previousElementSibling as HTMLElement | null : null;
      const reserved = sign ? sign.offsetWidth + (parseFloat(getComputedStyle(box).columnGap) || 0) : 0;
      const available = width - reserved - 4;
      if (natural > available && available > 0) {
        const max = parseFloat(getComputedStyle(node).fontSize);
        node.style.fontSize = Math.floor(max * available / natural * 10) / 10 + 'px';
      }
    }
    fit();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (width !== box.clientWidth) fit();
    });
    observer?.observe(box);
    document.fonts?.addEventListener('loadingdone', fit);
    window.addEventListener('resize', fit);
    return () => {
      observer?.disconnect();
      document.fonts?.removeEventListener('loadingdone', fit);
      window.removeEventListener('resize', fit);
    };
  }, [text, enabled, reserveSign]);
  return ref;
}
