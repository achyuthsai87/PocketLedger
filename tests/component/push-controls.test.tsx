import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { forgetPushDevice, PushControls, usePaymentPush } from '@/app/PushControls';

const subscription = { endpoint: 'https://web.push.apple.com/abc', toJSON: () => ({ endpoint: 'https://web.push.apple.com/abc', keys: {} }), unsubscribe: async () => true };
let calls: { url: string; auth: string; method: string; body?: string }[] = [];
function fakePhone(status: (url: string, body?: string) => number) {
  calls = [];
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('standalone'), addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: async () => 'granted' });
  vi.stubGlobal('PushManager', function PushManager() {});
  const pushManager = { getSubscription: async () => subscription, subscribe: async () => subscription };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve({ pushManager, showNotification: vi.fn().mockResolvedValue(undefined) }), addEventListener() {}, removeEventListener() {} } });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, method: init.method!, auth: (init.headers as Record<string, string>).Authorization ?? "", ...(init.body ? { body: String(init.body) } : {}) });
    const code = status(url, init.body ? String(init.body) : undefined);
    return code === 4030 ? new Response('{"error":"invite"}', { status: 403 }) : new Response(null, { status: code });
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

function WithRefresh() {
  usePaymentPush();
  return <PushControls />;
}

describe('phone reminders', () => {
  it('retries a failed upload when the app returns to the foreground', async () => {
    await repo.updateSettings(getDb(), { onboarded: true });
    localStorage.setItem('pl-device-push-v2', 'b'.repeat(43));
    localStorage.setItem('pl-push-morning', 'off');
    localStorage.setItem('pl-push-nightly', 'off');
    fakePhone(() => calls.length === 1 ? 503 : 204);
    render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><WithRefresh /></LedgerProvider></UIProvider></MemoryRouter>);
    await screen.findByText(/Retrying automatically/, {}, { timeout: 3000 });
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByText(/Schedule updated/);
    expect(calls.map(c => c.method)).toEqual(['PUT', 'PUT']);
  });

  it('checks banner display without contacting the push service', async () => {
    localStorage.setItem('pl-device-push-v2', 'a'.repeat(43));
    fakePhone(() => 204);
    renderPush();
    fireEvent.click(await screen.findByRole('button', { name: 'Test banner on this phone only' }));
    expect(await screen.findByText(/Local test requested/)).toBeInTheDocument();
    expect((await navigator.serviceWorker.ready).showNotification).toHaveBeenCalledOnce();
    expect(calls).toEqual([]);
  });

  it('tests the registered phone without replacing the schedule', async () => {
    localStorage.setItem('pl-device-push-v2', 'a'.repeat(43));
    fakePhone(() => 204);
    renderPush();
    fireEvent.click(await screen.findByRole('button', { name: 'Send test notification' }));
    expect(await screen.findByText(/push service accepted the test/)).toBeInTheDocument();
    expect(calls.map(c => c.method)).toEqual(['POST']);
  });

  it('turns on with no key: the phone makes its own token', async () => {
    fakePhone(() => 204);
    renderPush();
    expect(screen.queryByLabelText(/activation key/i)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on phone reminders' }));
    expect(await screen.findByRole('button', { name: 'Turn off phone reminders' })).toBeInTheDocument();
    expect(JSON.parse(calls[0]!.body!)).not.toHaveProperty('kinds');
    const token = localStorage.getItem('pl-device-push-v2')!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(calls).toEqual([{ url: expect.stringMatching(/\/v2\/schedule$/), method: 'PUT', auth: 'Bearer ' + token, body: expect.any(String) }]);
  });

  it('uploads aligned categories only after the active worker confirms version 1', async () => {
    fakePhone(() => 204);
    Object.assign(await navigator.serviceWorker.ready, {
      active: { postMessage(message: string, [port]: MessagePort[]) {
        if (message === 'alert-version') port!.postMessage(1);
      } },
    });
    renderPush();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on phone reminders' }));
    await screen.findByRole('button', { name: 'Turn off phone reminders' });
    const plan = JSON.parse(calls[0]!.body!);
    expect(plan.version).toBe(1);
    expect(plan.kinds).toHaveLength(plan.times.length);
    expect(plan.kinds).toContain('SAFE_TO_SPEND');
    expect(plan.kinds).toContain('EVENING_REVIEW');
  });

  it('a phone with the old key keeps working until the worker is updated, then moves over', async () => {
    localStorage.setItem('pl-device-push-v1', 'old-key');
    fakePhone(url => url.endsWith('/v2/schedule') ? 403 : 204); // worker not yet updated
    renderPush();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off phone reminders' }));
    await waitFor(() => expect(calls.map(c => [new URL(c.url).pathname, c.method, c.auth === 'Bearer old-key'])).toEqual([['/v2/schedule', 'DELETE', false], ['/schedule', 'DELETE', true]]));
    expect(localStorage.getItem('pl-device-push-v1')).toBeNull();
  });

  it('asks a new phone for an invite code and sends it', async () => {
    fakePhone((_url, body) => (body && JSON.parse(body).invite === 'FAMILY-7Q2K-9XMB' ? 204 : 4030));
    renderPush();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on phone reminders' }));
    const field = await screen.findByLabelText(/Invite code/);
    expect(screen.getByText(/Enter the invite code/)).toBeInTheDocument();
    expect(localStorage.getItem('pl-device-push-v2')).toBeNull();
    fireEvent.change(field, { target: { value: 'wrong-code-0000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on phone reminders' }));
    expect(await screen.findByText(/didn’t work/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Invite code/), { target: { value: ' FAMILY-7Q2K-9XMB ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on phone reminders' }));
    expect(await screen.findByRole('button', { name: 'Turn off phone reminders' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Invite code/)).toBeNull();
    expect(localStorage.getItem('pl-device-push-v2')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('says so when the group is full', async () => {
    fakePhone(() => 429);
    renderPush();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on phone reminders' }));
    expect(await screen.findByText(/can’t take new phones right now/)).toBeInTheDocument();
    expect(localStorage.getItem('pl-device-push-v2')).toBeNull();
  });

  it('allows a supported Android browser to subscribe without standalone mode', async () => {
    fakePhone(() => 204);
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android Chrome');
    try {
      renderPush();
      fireEvent.click(await screen.findByRole('button', { name: 'Turn on phone reminders' }));
      expect(await screen.findByRole('button', { name: 'Turn off phone reminders' })).toBeInTheDocument();
    } finally { agent.mockRestore(); }
  });

  it('explains how to get reminders when the app isn’t on the Home Screen', async () => {
    fakePhone(() => 204);
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    renderPush();
    expect(await screen.findByText(/add PocketLedger to your Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on phone reminders' })).toBeNull();
  });

  it('erasing the app’s data removes this phone from the reminder service', async () => {
    localStorage.setItem('pl-device-push-v2', 'a'.repeat(43));
    fakePhone(() => 204);
    await forgetPushDevice();
    expect(calls).toEqual([{ url: expect.stringMatching(/\/v2\/schedule$/), method: 'DELETE', auth: 'Bearer ' + 'a'.repeat(43) }]);
    expect(localStorage.getItem('pl-device-push-v2')).toBeNull();
  });
});
