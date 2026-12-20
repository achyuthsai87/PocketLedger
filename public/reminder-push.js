/* global self */
// The push itself carries no data. Payment alerts are sent at 9 AM and the evening check at 9 PM,
// so the hour on this phone says which one this is.
const evening = () => new Date().getHours() >= 17;
self.addEventListener('push', event => {
  const nightly = evening();
  event.waitUntil(self.registration.showNotification('PocketLedger', {
    body: nightly ? 'Have you added today’s transactions yet?' : 'Open PocketLedger to check your payment reminders.',
    tag: nightly ? 'pocketledger-evening' : 'pocketledger-reminders',
    data: { nightly },
    icon: new URL('pwa-192.png', self.registration.scope).href,
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const nightly = !!event.notification.data?.nightly;
  event.waitUntil((async () => {
    const target = new URL(nightly ? '#/transactions' : '#/notifications', self.registration.scope);
    const windows = await self.clients.matchAll({ type: 'window' });
    const app = windows.find(client => client.url.startsWith(self.registration.scope));
    if (!app) return self.clients.openWindow(target.href);
    await app.focus();
    app.postMessage({ type: nightly ? 'open-activity' : 'open-payment-reminders' });
  })());
});
