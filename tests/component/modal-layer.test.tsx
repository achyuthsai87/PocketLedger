import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ConfirmHost, Sheet } from '@/components/ui';
import { UIProvider, useUI } from '@/app/ui';
import { anyBusy, anyDirty, useDirty } from '@/app/modalLayer';

function Form({ busy = false }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('default');
  const dirty = useDirty(text);
  return <>
    <main id="main"><button onClick={() => setOpen(true)}>Open</button></main>
    <nav aria-label="Main" /><button data-add>Add</button>
    {open && <Sheet open busy={busy} dirty={dirty} title="Example" onClose={() => setOpen(false)}>
      <input value={text} onChange={e => setText(e.target.value)} />
    </Sheet>}
    <ConfirmHost />
  </>;
}

it('locks background controls and restores focus after a reverted edit closes cleanly', async () => {
  const user = userEvent.setup();
  render(<UIProvider><Form /></UIProvider>);
  const trigger = screen.getByText('Open');
  await user.click(trigger);
  for (const el of [trigger.parentElement, screen.getByRole('navigation'), screen.getByText('Add')]) expect(el).toHaveAttribute('inert');
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: 'changed' } });
  expect(anyDirty()).toBe(true);
  fireEvent.change(field, { target: { value: 'default' } });
  expect(anyDirty()).toBe(false);
  field.focus();
  await user.tab();
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  await user.tab({ shift: true });
  expect(field).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(trigger.parentElement).not.toHaveAttribute('inert');
  expect(trigger).toHaveFocus();
});

it('ignores Escape, Close and scrim taps during a write', async () => {
  const user = userEvent.setup();
  render(<UIProvider><Form busy /></UIProvider>);
  await user.click(screen.getByText('Open'));
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.click(screen.getByRole('dialog').closest('[data-overlay]')!.querySelector('.sheet-backdrop')!);
  expect(anyBusy()).toBe(true);
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('cancels a superseded confirmation and settles the second separately', async () => {
  const settled = vi.fn();
  function Requests() {
    const { confirm } = useUI();
    return <button onClick={() => {
      const spec = { title: 'Remove?', message: 'Check' };
      void Promise.all([confirm(spec), confirm(spec)]).then(settled);
    }}>Ask</button>;
  }
  render(<UIProvider><Requests /><ConfirmHost /></UIProvider>);
  fireEvent.click(screen.getByText('Ask'));
  expect(screen.getByText('Cancel')).toHaveFocus();
  fireEvent.click(screen.getByText('Confirm'));
  await waitFor(() => expect(settled).toHaveBeenCalledWith([false, true]));
});

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [true] }),
}));

it('requires explicit consent before applying an update over a draft', async () => {
  const { UpdateProvider, useUpdates } = await import('@/app/updates');
  function UpdateAction() {
    const update = useUpdates();
    return <Sheet open dirty onClose={() => {}} title="Draft">
      <button onClick={() => void update.apply()}>Update</button>
      <span>{update.applying ? 'Applying' : 'Waiting'}</span>
    </Sheet>;
  }
  render(<UIProvider><UpdateProvider><UpdateAction /><ConfirmHost /></UpdateProvider></UIProvider>);
  fireEvent.click(screen.getByText('Update'));
  expect(screen.getByRole('alertdialog')).toHaveAccessibleName('Discard changes and update?');
  fireEvent.click(screen.getByText('Keep editing'));
  expect(screen.getByText('Waiting')).toBeVisible();
  expect(anyDirty()).toBe(true);
});
