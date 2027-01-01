import { expect, test } from '@playwright/test';
import { exploreSample, slid } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await exploreSample(page);
  await expect(page.locator('.dock a[aria-current]')).toHaveText('Home');
});

test('a cancelled dock gesture cannot activate a tab on release or swallow the next tap', async ({ page }) => {
  const activity = page.locator('.dock a[href="#/transactions"]');
  const result = await activity.evaluate(link => {
    const r = link.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    // Synthetic pointer IDs are unknown to the browser's native capture API.
    const capture = link.setPointerCapture;
    link.setPointerCapture = () => {};
    const send = (type: string, dx: number, dy: number) => link.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 42, isPrimary: true, pointerType: 'touch', clientX: x + dx, clientY: y + dy,
    }));
    const gestures = [[0, 8], [22, 20], [100, 0]] as const;
    const results = gestures.map(([dx, dy], i) => {
      send('pointerdown', 0, 0);
      send('pointermove', dx, dy);
      send(i === 2 ? 'lostpointercapture' : 'pointercancel', dx, dy);
      send('pointerup', dx, dy);
      return link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    });
    link.setPointerCapture = capture;
    return results;
  });
  expect(result).toEqual([false, false, false]);
  await expect(page.locator('.dock a[aria-current]')).toHaveText('Home');
  if (test.info().project.name === 'iphone') await activity.tap();
  else await activity.click();
  await expect(activity).toHaveAttribute('aria-current', 'page');
});

test('a new tab interrupts a slide and removes the inert outgoing layer', async ({ page }) => {
  const accounts = page.locator('#main a[href="#/accounts"]').first();
  await expect(accounts).toBeVisible();
  const during = await accounts.evaluate(async el => {
    (el as HTMLElement).click();
    await Promise.resolve();
    const layer = document.querySelector<HTMLElement>('[data-outgoing]');
    const result = { inert: layer?.querySelector<HTMLElement>(':scope > *')?.inert, duplicateId: !!layer?.querySelector('[id]') };
    document.querySelector<HTMLAnchorElement>('.dock a[href="#/transactions"]')!.click();
    return result;
  });
  expect(during).toEqual({ inert: true, duplicateId: false });
  await slid(page);
  await expect(page.locator('[data-outgoing]')).toHaveCount(0);
  await expect(page.locator('.dock a[aria-current]')).toHaveText('Activity');
  await expect(page).toHaveURL(/#\/transactions$/);
});

test('motion-enabled navigation never waits on a browser screenshot', async ({ page }) => {
  await page.evaluate(() => {
    Object.defineProperty(document, 'startViewTransition', { configurable: true, value() {
      document.body.dataset.captured = 'yes';
      throw new Error('Blocking capture');
    } });
  });
  await page.locator('#main a[href="#/accounts"]').first().click();
  await expect(page.locator('#main h1')).toHaveText('Accounts');
  await expect(page.locator('body')).not.toHaveAttribute('data-captured', 'yes');
  await slid(page);
  await expect(page.locator('[data-outgoing]')).toHaveCount(0);
});

test('Open from a held account returns to Accounts in one Back step', async ({ page }) => {
  await page.goto('/#/accounts');
  const row = page.getByRole('link', { name: /Sample Savings/ });
  await row.click({ delay: 600 });
  await page.getByRole('menuitem', { name: 'Open', exact: true }).click();
  const back = page.getByRole('button', { name: 'Back to Accounts' });
  await expect(back).toBeVisible();
  await slid(page);
  await back.click();
  await expect(page).toHaveURL(/#\/accounts$/);
  await expect(row).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCount(0);
});
