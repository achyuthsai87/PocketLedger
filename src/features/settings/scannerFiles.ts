interface Asset { path: string; size: number; hash: string }
interface Manifest { cache: string; files: Asset[] }

async function valid(response: Response, asset: Asset) {
  if (response.status !== 200) return false;
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== asset.size) return false;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') === asset.hash;
}

// Verify one file at a time to bound memory on phones. Keep completed files
// across interruptions. Only write to the scanner cache for this app scope.
export async function checkScanner(download: boolean, progress: (done: number, total: number) => void, signal?: AbortSignal) {
  if (!navigator.serviceWorker?.controller) throw new Error('Scanner needs an active service worker');
  const base = new URL('./', document.baseURI);
  const response = await fetch(new URL('scanner-files.json', base), { signal });
  const { cache, files } = await response.json() as Manifest;
  if (!response.ok || !/^paddle-ocr-v\d+-small-\d+\.\d+\.\d+$/.test(cache) || !files?.length) throw new Error('Scanner unavailable');
  const store = await caches.open(cache);
  const total = files.reduce((sum, asset) => sum + asset.size, 0);
  let done = 0;
  for (const asset of files) {
    if (signal?.aborted) throw signal.reason;
    const url = new URL(asset.path, base);
    if (!url.href.startsWith(base.href) || !/^(assets|ocr|paddle-ocr)\//.test(asset.path)) throw new Error('Invalid scanner path');
    const saved = await store.match(url);
    if (!saved || !await valid(saved, asset)) {
      if (!download) continue;
      if (saved) await store.delete(url);
      const source = new URL(url);
      source.searchParams.set('prepare-ocr', asset.hash);
      const fresh = await fetch(source, { cache: 'no-store', signal });
      if (!await valid(fresh.clone(), asset)) throw new Error('Scanner download incomplete');
      await store.put(url, fresh);
    }
    done += asset.size;
    if (download) progress(done, total);
  }
  return { ready: done === total, remaining: total - done };
}
