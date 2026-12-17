import { useRef, useState } from 'react';
import { useUI } from './ui';

/** Share one lock across mutually exclusive operations, including same-frame taps. */
export function useAction() {
  const { toast } = useUI();
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);

  async function run(write: () => Promise<unknown>, success?: string) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await write();
      if (success) toast(success);
    } catch (error) {
      toast(error instanceof Error && error.message ? error.message : 'That didn’t save. Please try again.', { tone: 'error' });
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return { busy, run };
}
