import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { forgetPushDevice, PushControls } from '@/app/PushControls';

const subscription = { endpoint: 'https://web.push.apple.com/abc', toJSON: () => ({ endpoint: 'https://web.push.apple.com/abc', keys: {} }), unsubscribe: async () => true };
let calls: { url: string; auth: string; method: string }[] = [];
function fakePhone(status: (url: string) => number) {
  calls = [];
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('standalone'), addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: async () => 'granted' });
  vi.stubGlobal('PushManager', function PushManager() {});
  const pushManager = { getSubscription: async () => subscription, subscribe: async () => subscription };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve({ pushManager }), addEventListener() {}, removeEventListener() {} } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method!, auth: (init.headers as Record<string, string>).Authorization ?? "" });
    return new Response(null, { status: status(url) });
  });
}
beforeEach(async () => {
  localStorage.clear();
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
});
afterEach(() => vi.unstubAllGlobals());
const renderPush = () => render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><PushControls /></LedgerProvider></UIProvider></MemoryRouter>);

describe('iPhone reminders', () => {
  it('turns on with no key: the phone makes its own token', async () => {
    fakePhone(() => 204);
    renderPush();
    expect(screen.queryByLabelText(/activation key/i)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on iPhone reminders' }));
    expect(await screen.findByRole('button', { name: 'Turn off iPhone reminders' })).toBeInTheDocument();
    const token = localStorage.getItem('pl-device-push-v2')!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(calls).toEqual([{ url: expect.stringMatching(/\/v2\/schedule$/), method: 'PUT', auth: 'Bearer ' + token }]);
  });

  it('a phone with the old key keeps working until the worker is updated, then moves over', async () => {
    localStorage.setItem('pl-device-push-v1', 'old-key');
    fakePhone(url => url.endsWith('/v2/schedule') ? 403 : 204); // worker not yet updated
    renderPush();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off iPhone reminders' }));
    await waitFor(() => expect(calls.map(c => [new URL(c.url).pathname, c.method, c.auth === 'Bearer old-key'])).toEqual([['/v2/schedule', 'DELETE', false], ['/schedule', 'DELETE', true]]));
    expect(localStorage.getItem('pl-device-push-v1')).toBeNull();
  });

  it('says so when the group is full', async () => {
    fakePhone(() => 429);
    renderPush();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on iPhone reminders' }));
    expect(await screen.findByText(/full for today/)).toBeInTheDocument();
    expect(localStorage.getItem('pl-device-push-v2')).toBeNull();
  });

  it('explains how to get reminders when the app isn’t on the Home Screen', async () => {
    fakePhone(() => 204);
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    renderPush();
    expect(await screen.findByText(/add PocketLedger to your Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on iPhone reminders' })).toBeNull();
  });

  it('erasing the app’s data removes this phone from the reminder service', async () => {
    localStorage.setItem('pl-device-push-v2', 'a'.repeat(43));
    fakePhone(() => 204);
    await forgetPushDevice();
    expect(calls).toEqual([{ url: expect.stringMatching(/\/v2\/schedule$/), method: 'DELETE', auth: 'Bearer ' + 'a'.repeat(43) }]);
    expect(localStorage.getItem('pl-device-push-v2')).toBeNull();
  });
});
