import { expect, it, vi } from 'vitest';
import script from '../../public/reminder-push.js?raw';
import { alerts, parseAlert } from '@/domain/alertProtocol';

const scheduledAt = Date.parse('2026-03-08T04:00:00Z');
async function receive(data: string) {
  const showNotification = vi.fn();
  const openWindow = vi.fn();
  const self = {
    registration: { scope: 'https://example.org/app/', showNotification },
    clients: { matchAll: async () => [], openWindow },
    PocketMorning: { alerts, parseAlert, currentMorningAlert: async () => 'available amount', currentSavingsAlert: async () => 'goal' },
    addEventListener: vi.fn(),
    // Cache storage deliberately unavailable, as on a locked or cleared phone.
  };
  new Function('self', script)(self);
  const listener = (name: string) => self.addEventListener.mock.calls.find(call => call[0] === name)![1];
  let done: Promise<void> | undefined;
  const waitUntil = (p: Promise<void>) => { done = p; };
  listener('push')({ data: { text: () => data }, waitUntil });
  await done;
  const banner = showNotification.mock.calls[0]?.[1];
  if (banner) {
    listener('notificationclick')({ notification: { ...banner, close: vi.fn() }, waitUntil });
    await done;
  }
  return { banner, url: openWindow.mock.calls[0]?.[0] };
}

it.each([
  ['SAFE_TO_SPEND', 'available amount', '/'],
  ['EVENING_REVIEW', 'Review today', '/transactions'],
  ['SAVINGS_CONTRIBUTION', 'goal', '/budget'],
  ['PAYMENT_UPCOMING', 'payment reminders', '/notifications'],
  ['PAYMENT_DUE', 'payment reminders', '/notifications'],
])('routes delayed %s by type without a cached zone', async (type, body, route) => {
  const { banner, url } = await receive(JSON.stringify({ version: 1, type, scheduledAt }));
  expect(banner.body).toContain(body);
  expect(url).toBe('https://example.org/app/#' + route);
});

it('accepts timestamp schedules and rejects unknown types or versions', async () => {
  expect((await receive('reminder:' + scheduledAt)).banner).toBeDefined();
  for (const [version, type] of [[2, 'SAFE_TO_SPEND'], [1, '__proto__'], [1, 'unknown']]) {
    expect((await receive(JSON.stringify({ version, type, scheduledAt }))).banner).toBeUndefined();
  }
});
