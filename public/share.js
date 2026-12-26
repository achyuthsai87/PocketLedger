/* global self */
// Installed PWA share target. Never put images, messages or amounts in URLs or caches.
const incomingShares = new Map();
self.addEventListener('fetch', event => {
  if (event.request.method !== 'POST' || event.request.url !== new URL('share-receipt', self.registration.scope).href) return;
  event.respondWith((async () => {
    const data = await event.request.formData();
    const image = data.get('image');
    const token = crypto.randomUUID();
    const receipt = image instanceof File && image.type.startsWith('image/') && image.size <= 15000000 ? image : null;
    incomingShares.set(token, {image:receipt, text:String(data.get('text') || '').slice(0,8000)});
    setTimeout(() => incomingShares.delete(token), 90000);
    return Response.redirect(self.registration.scope + '#/capture?share=' + token,303);
  })());
});
self.addEventListener('message', event => {
  const token = event.data?.receiptToken;
  if (!token || !event.ports[0]) return;
  event.ports[0].postMessage(incomingShares.get(token));
  incomingShares.delete(token);
});
