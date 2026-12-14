import { expect, test } from '@playwright/test';

/**
 * Opening the Add sheet must not make the page move. A headless browser has no on-screen keyboard, so
 * this checks what holds the screen still: the page behind is locked while a sheet is open, the sheet
 * follows the visible area (which shrinks when the keyboard opens), and sideways panning is off.
 */
test('the Add sheet keeps the page still, stays inside the visible area, and gives the scroll back on close', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  const main = page.locator('#main');
  await expect(main).toHaveCSS('overflow-y', 'auto');

  await page.getByRole('button', { name: 'Add a transaction' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(main).toHaveCSS('overflow-y', 'hidden'); // the page behind can't scroll under your finger
  expect(await page.evaluate(() => [window.scrollX, window.scrollY, document.documentElement.scrollTop, document.body.scrollTop])).toEqual([0, 0, 0, 0]);

  // When the visible area shrinks (a keyboard), the sheet stays inside it.
  const vp = page.viewportSize()!;
  const short = Math.round(vp.height * 0.55);
  await page.setViewportSize({ width: vp.width, height: short });
  await expect.poll(async () => (await dialog.boundingBox())!.y + (await dialog.boundingBox())!.height).toBeLessThanOrEqual(short + 1);
  expect((await dialog.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await page.setViewportSize(vp);

  // Nothing but vertical panning on the sheet and the page.
  const actions = await page.evaluate(() => ['html', 'body', '#main', '[role=dialog]', '[role=dialog] input'].map((s) => getComputedStyle(document.querySelector(s)!).touchAction));
  expect(actions).toEqual(['pan-y', 'pan-y', 'pan-y', 'pan-y', 'pan-y']);

  await page.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(main).toHaveCSS('overflow-y', 'auto'); // scrolling works again
});

test('no scroll bar is drawn on the page or in sheets, but they still scroll', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  await page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: 'Transactions' }).click();
  const hidden = (sel: string) => page.evaluate((s) => {
    const el = document.querySelector(s) as HTMLElement;
    return { width: getComputedStyle(el).scrollbarWidth, bar: el.offsetWidth - el.clientWidth, scrolls: el.scrollHeight > el.clientHeight };
  }, sel);
  const m = await hidden('#main');
  expect(m.width).toBe('none');
  expect(m.bar).toBe(0);
  await expect.poll(async () => (await hidden('#main')).scrolls).toBe(true); // the list has loaded and still scrolls
  await page.getByRole('button', { name: 'Add a transaction' }).first().click();
  const s = await hidden('[role=dialog] > div:nth-child(2)');
  expect(s.width).toBe('none');
  expect(s.bar).toBe(0);
});
