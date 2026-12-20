/* global self */
self.addEventListener('push', event => {
  event.waitUntil(self.registration.showNotification('PocketLedger', {
    body: 'Open PocketLedger to check your payment reminders.',
    tag: 'pocketledger-reminders',
    icon: new URL('pwa-192.png', self.registration.scope).href,
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL('#/notifications', self.registration.scope);
    const windows = await self.clients.matchAll({ type: 'window' });
    const app = windows.find(client => client.url.startsWith(self.registration.scope));
    if (!app) return self.clients.openWindow(target.href);
    await app.focus();
    app.postMessage({ type: 'open-payment-reminders' });
  })());
});
