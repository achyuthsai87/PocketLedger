// Imported by the generated service worker. Cache Storage is shared across scopes.
/* global worker, current, assets */
{
  const version = name => /^paddle-ocr-v(\d+)-small-(\d+)\.(\d+)\.(\d+)$/.exec(name)?.slice(1).map(Number);
  const active = version(current);
  const scope = worker.registration.scope;
  const shipped = new Set(assets);
  const chunk = /^assets\/(?:pdf\.worker\.min-|opencv-|paddleReceipt-|worker-entry-|paddleRuntime\.worker-|ort\.bundle\.min-|ort-wasm-)/;

  async function cleanup() {
    if (!active) return;
    for (const name of await worker.caches.keys()) {
      const parts = version(name);
      if (!parts) continue;
      const difference = parts.findIndex((part, i) => part !== active[i]);
      if (difference !== -1 && parts[difference] > active[difference]) continue;
      const cache = await worker.caches.open(name);
      for (const request of await cache.keys()) {
        if (!request.url.startsWith(scope)) continue;
        const path = request.url.slice(scope.length).split('?')[0];
        const stale = name !== current;
        if ((stale && (path.startsWith('paddle-ocr/') || path.startsWith('ocr/'))) || (chunk.test(path) && (stale || !shipped.has(path)))) {
          await cache.delete(request);
        }
      }
      if (name !== current && !(await cache.keys()).length) await worker.caches.delete(name);
    }
  }

  // Storage access can be denied. Never block an update on optional cleanup.
  worker.addEventListener('activate', event => event.waitUntil(cleanup().catch(() => {})));
}
