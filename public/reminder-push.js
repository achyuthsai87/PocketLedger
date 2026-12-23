/* global self */
self.addEventListener('message', event => {
  if (event.data === 'alert-version' && self.PocketMorning?.parseAlert) event.ports[0]?.postMessage(1);
});
async function showReminder(data) {
  const alert = self.PocketMorning?.parseAlert?.(data);
  const scheduled = /^reminder:(\d{13})$/.exec(data);
  if (!alert && !scheduled && data !== 'reminder') return;
  const now = alert ? new Date(alert.scheduledAt) : scheduled ? new Date(Number(scheduled[1])) : new Date();
  let minutes = now.getHours() * 60 + now.getMinutes();
  let payment;
  const due = String(now.getTime());
  const isPayment = alert?.type.startsWith('PAYMENT_');
  if (scheduled || isPayment) {
    try {
      const cache = await self.caches.open('pl-alert-zone');
      const zone = scheduled && await (await cache.match(new URL('alert-zone', self.registration.scope)))?.text();
      if (zone) {
        const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
        const [h, m] = clock.format(now).split(':').map(Number);
        minutes = h * 60 + m;
      }
      const stored = await cache.match(new URL('payment-previews', self.registration.scope));
      const items = (await stored?.json())?.[due];
      if (Array.isArray(items) && items.length) payment = items.join('\n');
    } catch { /* phone time still works if storage was cleared */ }
  }
  if (alert ? alert.type === 'SAVINGS_CONTRIBUTION' : scheduled && minutes === 600 && !payment) {
    let body;
    try {
      body = await Promise.race([
        self.PocketMorning.currentSavingsAlert(now),
        new Promise(resolve => setTimeout(resolve, 4000)),
      ]);
    } catch { /* Storage may be unavailable while locked. */ }
    if (body === '') return;
    return self.registration.showNotification('PocketLedger', {
      body: body || 'Check today’s savings goals in PocketLedger.',
      tag: 'pocketledger-savings-' + due,
      data: { kind: 'SAVINGS_CONTRIBUTION' },
      icon: new URL('pwa-192.png', self.registration.scope).href,
    });
  }
  // Only legacy pushes infer their type from a clock.
  const nightly = alert ? alert.type === 'EVENING_REVIEW' : (minutes >= 19 * 60 && minutes < 20 * 60) || minutes >= 20 * 60 + 45;
  const morning = alert ? alert.type === 'SAFE_TO_SPEND' : minutes >= 9 * 60 + 30 && minutes < 10 * 60;
  let summary;
  if (morning && !payment) {
    try {
      summary = await Promise.race([
        self.PocketMorning.currentMorningAlert(),
        new Promise(resolve => setTimeout(resolve, 4000)),
      ]);
    } catch { /* Storage may be unavailable while the phone is locked. */ }
  }
  return self.registration.showNotification('PocketLedger', {
    body: payment || (morning ? summary || 'Safe to Spend is unavailable right now.' : nightly ? 'Review today’s transactions and add anything you missed.' : 'Open PocketLedger to check your payment reminders.'),
    tag: alert ? `pocketledger-${alert.type}-${due}` : morning ? 'pocketledger-safe-to-spend' : nightly ? `pocketledger-evening-${Math.floor(now.getTime() / 60000)}` : `pocketledger-reminders-${Math.floor(now.getTime() / 3600000)}`,
    data: { kind: alert?.type, nightly: !payment && nightly, morning: !payment && morning },
    icon: new URL('pwa-192.png', self.registration.scope).href,
  });
}

self.addEventListener('push', event => {
  if (event.data?.text() === 'test') {
    event.waitUntil(self.registration.showNotification('PocketLedger', {
      body: 'Test notification received. Your phone can receive PocketLedger alerts.',
      tag: 'pocketledger-test',
      icon: new URL('pwa-192.png', self.registration.scope).href,
    }));
    return;
  }
  event.waitUntil(showReminder(event.data?.text() || ''));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const morning = !!event.notification.data?.morning;
  const nightly = !!event.notification.data?.nightly;
  const kind = event.notification.data?.kind;
  const definitions = self.PocketMorning?.alerts;
  const definition = definitions && Object.hasOwn(definitions, kind) ? definitions[kind] : undefined;
  event.waitUntil((async () => {
    const target = new URL(definition ? '#' + definition.route : morning ? '#/' : nightly ? '#/transactions' : '#/notifications', self.registration.scope);
    const windows = await self.clients.matchAll({ type: 'window' });
    const app = windows.find(client => client.url.startsWith(self.registration.scope));
    if (!app) return self.clients.openWindow(target.href);
    await app.focus();
    app.postMessage({ type: definition ? definition.action : morning ? 'open-safe-to-spend' : nightly ? 'open-activity' : 'open-payment-reminders' });
  })());
});
