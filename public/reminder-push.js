/* global self */
// The push itself carries no data. Reminder alerts are sent at 9 AM, 10 AM and 8 PM and the evening
// check at 9, 9:30 and 9:50 PM, so the time on this phone says which one this is (8 PM sends can run late).
const evening = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes() >= 20 * 60 + 45; };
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
