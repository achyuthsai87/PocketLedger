import { openAdd } from './helpers';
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

  await openAdd(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(main).toHaveCSS('overflow-y', 'hidden'); // the page behind can't scroll under your finger
  expect(await page.evaluate(() => [window.scrollX, window.scrollY, document.documentElement.scrollTop, document.body.scrollTop])).toEqual([0, 0, 0, 0]);

  // When the visible area shrinks (a keyboard), the sheet stays inside it.
  const vp = page.viewportSize()!;
  const short = Math.round(vp.height * 0.55);
  await page.setViewportSize({ width: vp.width, height: short });
  await expect.poll(async () => {
    const box = await dialog.boundingBox();
    return !!box && box.y >= 0 && box.y + box.height <= short + 1;
  }).toBe(true);
  await page.setViewportSize(vp);

  // Nothing but vertical panning on the sheet and the page.
  const actions = await page.evaluate(() => ['html', 'body', '#main', '[role=dialog]', '[role=dialog] input'].map((s) => getComputedStyle(document.querySelector(s)!).touchAction));
  expect(actions).toEqual(['pan-y', 'pan-y', 'pan-y', 'pan-y', 'pan-y']);

  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(main).toHaveCSS('overflow-y', 'auto'); // scrolling works again
});

test('no scroll bar is drawn on the page or in sheets, but they still scroll', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  await page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: 'Activity' }).click();
  const hidden = (sel: string) => page.evaluate((s) => {
    const el = document.querySelector(s) as HTMLElement;
    return { width: getComputedStyle(el).scrollbarWidth, bar: el.offsetWidth - el.clientWidth, scrolls: el.scrollHeight > el.clientHeight };
  }, sel);
  const m = await hidden('#main');
  expect(m.width).toBe('none');
  expect(m.bar).toBe(0);
  await expect.poll(async () => (await hidden('#main')).scrolls).toBe(true); // the list has loaded and still scrolls
  await openAdd(page);
  const s = await hidden('[role=dialog] > div:nth-child(2)');
  expect(s.width).toBe('none');
  expect(s.bar).toBe(0);
});

test('a discard prompt keeps focus above a draft and protects the underlying screen', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  await openAdd(page);
  const amount = page.getByRole('dialog').getByLabel('Amount', { exact: true });
  await amount.fill('12.50');
  await expect(page.locator('#main')).toHaveAttribute('inert', '');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const alert = page.getByRole('alertdialog');
  const keep = alert.getByRole('button', { name: 'Keep editing' });
  await expect(keep).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(alert.getByRole('button', { name: 'Discard' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(keep).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(amount).toHaveValue('12.50');
  await page.keyboard.press('Escape');
  await alert.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#main')).not.toHaveAttribute('inert');
});
