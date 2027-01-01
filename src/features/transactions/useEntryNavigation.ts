import { useCallback, useLayoutEffect, useRef, useState } from 'react';

type Picker = 'accountId' | 'toAccountId' | 'categoryId' | 'date';

/** Restore focus and scroll depth when returning from a nested picker. */
export function useEntryNavigation() {
  const [picker, setPicker] = useState<Picker | null>(null);
  const [more, setMore] = useState(false);
  const detailTarget = useRef<string | undefined>(undefined);
  function showDetails(target?: string) {
    detailTarget.current = target;
    setMore(true);
  }
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (!more || !detailTarget.current) return;
    const field = form.current?.querySelector<HTMLElement>(detailTarget.current);
    if (!field) return;
    const frame = requestAnimationFrame(() => {
      field.scrollIntoView({ block: 'nearest' });
      if (field.matches('input')) field.focus({ preventScroll: true });
      detailTarget.current = undefined;
    });
    return () => cancelAnimationFrame(frame);
  }, [more]);
  const offsets = useRef<Partial<Record<Picker | 'form', number>>>({});
  const back = useCallback(() => {
    if (picker) offsets.current[picker] = panel.current?.parentElement?.scrollTop ?? 0;
    setPicker(null);
  }, [picker]);
  const openPicker = useCallback((which: Picker) => {
    offsets.current.form = form.current?.parentElement?.scrollTop ?? 0;
    setTrigger(document.activeElement as HTMLElement);
    setPicker(which);
  }, []);
  useLayoutEffect(() => {
    if (picker) {
      panel.current?.focus({ preventScroll: true });
      if (panel.current?.parentElement) panel.current.parentElement.scrollTop = offsets.current[picker] ?? 0;
    } else if (form.current?.parentElement && offsets.current.form !== undefined) {
      if (trigger && form.current.contains(trigger) && trigger.tagName === 'BUTTON') trigger.focus({ preventScroll: true });
      form.current.parentElement.scrollTop = offsets.current.form;
    }
  }, [picker, trigger]);
  return { picker, trigger, panel, form, back, openPicker, more, setMore, showDetails };
}
