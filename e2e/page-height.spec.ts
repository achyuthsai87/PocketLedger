import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

// Only the screen's own scroller may scroll. A page taller than the window (from a hidden label placed
// outside the scroller) would let iOS drag or bounce the whole app.
test('no screen makes the whole page taller than the window', async ({ page }) => {
  await exploreSample(page);
  const ids = await page.evaluate(() => new Promise<string[]>((resolve) => {
    const open = indexedDB.open('pocketledger');
    open.onsuccess = () => { const r = open.result.transaction('accounts').objectStore('accounts').getAllKeys(); r.onsuccess = () => resolve(r.result as string[]); };
  }));
  for (const path of ['/', '/transactions', '/analytics', '/budget', '/accounts', '/cards', '/debt', '/planner', '/recurring', ...ids.map((id) => `/accounts/${id}`)]) {
    await page.goto('/#' + path);
    await expect(page.locator('main')).toBeVisible();
    await page.waitForTimeout(300);
    const { doc, win } = await page.evaluate(() => ({ doc: document.scrollingElement!.scrollHeight, win: window.innerHeight }));
    expect(doc, path).toBeLessThanOrEqual(win + 1);
  }
});
