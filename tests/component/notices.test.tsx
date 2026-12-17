import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { UIProvider, useUI, type ToastSpec } from '@/app/ui';
import { Toaster } from '@/components/ui';

afterEach(() => vi.useRealTimers());

function Controls({ undo }: { undo?: () => Promise<void> }) {
  const { toast } = useUI();
  const show = (tone?: ToastSpec['tone']) => toast('Saved', { tone, action: undo && { label: 'Undo', run: undo } });
  return <>
    <button onClick={() => show()}>Send</button>
    <button onClick={() => show('error')}>Fail</button>
    <Toaster />
  </>;
}

function mount(undo?: () => Promise<void>) {
  render(<UIProvider><Controls undo={undo} /></UIProvider>);
  return () => fireEvent.click(screen.getByText('Send'));
}

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

it('announces by tone, replaces repeats, restarts expiry and allows manual dismissal', () => {
  vi.useFakeTimers();
  const send = mount();
  send();
  advance(3000);
  send();
  const status = within(screen.getByRole('status'));
  const errors = within(screen.getByRole('alert'));
  fireEvent.click(screen.getByText('Fail'));
  advance(3199);
  expect(status.getAllByText('Saved')).toHaveLength(1);
  advance(1);
  expect(status.queryByText('Saved')).toBeNull();
  advance(3799);
  expect(errors.getByText('Saved')).toBeInTheDocument();
  advance(1);
  expect(errors.queryByText('Saved')).toBeNull();
  send();
  fireEvent.click(status.getByText('Saved'));
  expect(status.queryByText('Saved')).toBeNull();
});

it('pauses the eight-second Undo window while a control has focus', () => {
  vi.useFakeTimers();
  mount(vi.fn())();
  advance(5000);
  const undo = screen.getByText('Undo');
  act(() => undo.focus());
  advance(9000);
  expect(undo).toBeInTheDocument();
  act(() => undo.blur());
  advance(2999);
  expect(undo).toBeInTheDocument();
  advance(1);
  expect(undo).not.toBeInTheDocument();
});

it('runs only the latest matching Undo once and waits for completion', async () => {
  let finish!: () => void;
  const undo = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const send = mount(undo);
  send();
  send();
  const button = screen.getByText('Undo');
  act(() => { button.click(); button.click(); });
  expect(undo).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('Undone')).toBeNull();
  await act(async () => finish());
  expect(within(screen.getByRole('status')).getByText('Undone')).toBeInTheDocument();
});

it('announces a rejected Undo without claiming it worked', async () => {
  mount(vi.fn().mockRejectedValue(new Error('Could not restore')))();
  fireEvent.click(screen.getByText('Undo'));
  await within(screen.getByRole('alert')).findByText('Could not restore');
  expect(screen.queryByText('Undone')).toBeNull();
});
