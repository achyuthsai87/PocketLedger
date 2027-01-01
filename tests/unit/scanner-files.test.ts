// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { checkScanner } from '@/features/settings/scannerFiles';

afterEach(() => vi.unstubAllGlobals());

function fixture() {
  const base = 'https://example.org/ledger/';
  const files = ['ocr/worker.min.js', 'paddle-ocr/model.tar'].map(path => ({
    path, size: path.length, hash: createHash('sha256').update(path).digest('hex'),
  }));
  const stored = new Map<string, Response>();
  const requests: string[] = [];
  const manifest = { files, cache: 'paddle-ocr-v6-small-0.4.2' };
  vi.stubGlobal('document', { baseURI: base });
  vi.stubGlobal('navigator', { serviceWorker: { controller: {} } });
  vi.stubGlobal('caches', { open: async () => ({
    delete: async (url: URL) => stored.delete(url.href),
    match: async (url: URL) => stored.get(url.href)?.clone(),
    put: async (url: URL, value: Response) => stored.set(url.href, value),
  }) });
  const network = { broken: true };
  vi.stubGlobal('fetch', async (url: URL) => {
    if (url.href === base + 'scanner-files.json') return Response.json(manifest);
    const path = url.pathname.slice('/ledger/'.length);
    requests.push(path);
    if (network.broken && path.endsWith('.tar')) throw new Error('offline');
    return new Response(path);
  });
  return { stored, base, requests, network };
}

it('resumes interrupted preparation, checks content and repairs only a damaged file', async () => {
  const { stored, base, requests, network } = fixture();
  const progress = vi.fn();
  await expect(checkScanner(true, progress)).rejects.toThrow('offline');
  expect(stored.size).toBe(1);
  expect((await checkScanner(false, progress)).ready).toBe(false);
  network.broken = false;
  expect((await checkScanner(true, progress)).ready).toBe(true);
  expect(requests).toEqual(['ocr/worker.min.js', 'paddle-ocr/model.tar', 'paddle-ocr/model.tar']);
  const [done, total] = progress.mock.calls.at(-1)!;
  expect(done).toBe(total);
  stored.set(base + 'ocr/worker.min.js', new Response('x'.repeat('ocr/worker.min.js'.length)));
  expect((await checkScanner(false, progress)).ready).toBe(false);
  expect((await checkScanner(true, progress)).ready).toBe(true);
  expect(requests.at(-1)).toBe('ocr/worker.min.js');
  expect((await checkScanner(false, progress)).ready).toBe(true);
});
