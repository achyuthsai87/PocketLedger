import { test, expect } from '@playwright/test';
import { readdirSync } from 'node:fs';

test('the offline contrast worker preserves faint print across a shadow', async ({ page }) => {
  await page.goto('/');
  const assets = readdirSync('dist/assets');
  const asset = (prefix: string) => {
    const file = assets.find(name => name.startsWith(prefix) && name.endsWith('.js'));
    if (!file) throw new Error('Missing built asset ' + prefix);
    return new URL('assets/' + file, page.url()).href;
  };
  const result = await page.evaluate(({ worker, library }) => new Promise<number[]>((resolve, reject) => {
    const active = new Worker(worker);
    active.onerror = () => reject(new Error('Contrast worker failed'));
    active.onmessage = event => {
      active.terminate();
      const data = event.data?.data;
      if (!data) return reject(new Error('OpenCV returned no pixels'));
      const level = (x: number) => data[x * 4];
      resolve([level(30) - level(32), level(94) - level(96), Math.abs(level(10) - level(110))]);
    };
    const pixels = new ImageData(128, 96);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const x = i / 4 % 128;
      const shade = x < 64 ? 145 : 230;
      pixels.data.fill(x === 32 || x === 96 ? shade - 30 : shade, i, i + 3);
      pixels.data[i + 3] = 255;
    }
    active.postMessage({ library, pixels }, [pixels.data.buffer]);
  }), { worker: asset('contrast.worker-'), library: asset('opencv-') });
  expect(result[0]).toBeGreaterThan(30);
  expect(result[1]).toBeGreaterThan(30);
  expect(result[2]).toBeLessThan(20);
});
