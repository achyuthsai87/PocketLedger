import { StrictMode } from 'react';
import { render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useBackHistory } from '@/app/backDismiss';
import { UIProvider } from '@/app/ui';
import { Sheet } from '@/components/ui';

it('rearms Back while saving and consumes an expected pop without closing a replacement', async () => {
  const close = vi.fn();
  function Host({ open, busy }: { open: boolean; busy: boolean }) {
    useBackHistory();
    return <UIProvider>
      {open && <Sheet open busy={busy} title="Form" onClose={close}>Draft</Sheet>}
    </UIProvider>;
  }
  const view = (open: boolean, busy: boolean) => <StrictMode><Host open={open} busy={busy} /></StrictMode>;
  const base = { idx: 4, key: 'list' };
  history.replaceState(base, '');
  const { rerender } = render(view(true, true));
  const marked = { ...base, pocketLedgerLayer: 1 };
  await waitFor(() => expect(history.state).toEqual(marked));
  const pop = () => {
    history.replaceState(base, '');
    window.dispatchEvent(new PopStateEvent('popstate', { state: base }));
  };
  pop();
  expect(history.state).toEqual(marked);
  expect(close).not.toHaveBeenCalled();
  const go = vi.spyOn(history, 'go').mockImplementation(() => {});
  try {
    rerender(view(false, false));
    await waitFor(() => expect(go).toHaveBeenCalledWith(-1));
    rerender(view(true, false));
    pop();
    expect(history.state).toEqual(marked);
    expect(close).not.toHaveBeenCalled();
    pop();
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    go.mockRestore();
  }
});
