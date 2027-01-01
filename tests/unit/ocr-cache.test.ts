import { expect, it, vi } from 'vitest';
import script from '../../scripts/ocr-cache.js?raw';

const current = 'paddle-ocr-v6-small-0.4.2';
const scope = 'https://example.org/ledger/';
const model = 'paddle-ocr/PP-OCRv6_small_rec.tar';
const chunk = 'assets/paddleReceipt-new.js';

async function activate(storage: Map<string, string[]>) {
  const worker = {
    registration: { scope },
    addEventListener: vi.fn(),
    caches: {
      keys: () => Array.from(storage.keys()),
      delete: (name: string) => storage.delete(name),
      open: (name: string) => ({
        keys: () => storage.get(name)!.map(path => ({ url: new URL(path, scope).href })),
        delete: ({ url }: Request) => storage.set(name, storage.get(name)!.filter(path => new URL(path, scope).href !== url)),
      }),
    },
  };
  new Function('worker', 'current', 'assets', script)(worker, current, [chunk]);
  const [type, handler] = worker.addEventListener.mock.calls[0]!;
  expect(type).toBe('activate');
  const waitUntil = vi.fn();
  handler({ waitUntil });
  await waitUntil.mock.calls[0]![0];
}

it('retires older OCR versions and obsolete chunks without crossing scopes or deleting current models', async () => {
  const storage = new Map([
    [current, [model, chunk + '?v=2', 'assets/paddleReceipt-old.js', 'assets/app.js']],
    ['paddle-ocr-v6-small-0.4.1', [model, chunk, 'ocr/worker.min.js', 'assets/pdf.worker.min-old.mjs']],
    ['paddle-ocr-v5-small-0.3.0', [model, '/other/' + model]],
    ['paddle-ocr-v6-small-0.4.10', [model]],
    ['pl-alert-zone', [model]],
  ]);
  await activate(storage);
  expect([...storage]).toEqual([
    [current, [model, chunk + '?v=2', 'assets/app.js']],
    ['paddle-ocr-v5-small-0.3.0', ['/other/' + model]],
    ['paddle-ocr-v6-small-0.4.10', [model]],
    ['pl-alert-zone', [model]],
  ]);
});

it('allows activation when cache storage is unavailable', async () => {
  const storage = new Map<string, string[]>();
  vi.spyOn(storage, 'keys').mockImplementation(() => { throw new Error('blocked'); });
  await expect(activate(storage)).resolves.toBeUndefined();
});
