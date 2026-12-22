/* global self */
// Scheduled pushes are distinguished by their delivery slot on this phone.
self.addEventListener('push', event => {
  if (event.data?.text() === 'test') {
    event.waitUntil(self.registration.showNotification('PocketLedger', {
      body: 'Test notification received. Your phone can receive PocketLedger alerts.',
      tag: 'pocketledger-test',
      icon: new URL('pwa-192.png', self.registration.scope).href,
    }));
    return;
  }
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const nightly = now.getHours() === 19 || minutes >= 20 * 60 + 45;
  const morning = minutes >= 9 * 60 + 30 && minutes < 10 * 60;
  event.waitUntil(self.registration.showNotification('PocketLedger', {
    body: morning ? 'Don’t forget to check your Safe to Spend amount for today.' : nightly ? 'Have you added today’s transactions yet?' : 'Open PocketLedger to check your payment reminders.',
    tag: morning ? 'pocketledger-safe-to-spend' : nightly ? `pocketledger-evening-${Math.floor(now.getTime() / 60000)}` : `pocketledger-reminders-${Math.floor(now.getTime() / 3600000)}`,
    data: { nightly, morning },
    icon: new URL('pwa-192.png', self.registration.scope).href,
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const morning = !!event.notification.data?.morning;
  const nightly = !!event.notification.data?.nightly;
  event.waitUntil((async () => {
    const target = new URL(morning ? '#/' : nightly ? '#/transactions' : '#/notifications', self.registration.scope);
    const windows = await self.clients.matchAll({ type: 'window' });
    const app = windows.find(client => client.url.startsWith(self.registration.scope));
    if (!app) return self.clients.openWindow(target.href);
    await app.focus();
    app.postMessage({ type: morning ? 'open-safe-to-spend' : nightly ? 'open-activity' : 'open-payment-reminders' });
  })());
});
