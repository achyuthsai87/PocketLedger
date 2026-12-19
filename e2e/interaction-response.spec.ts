import { expect, test, type Page } from '@playwright/test';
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
      if (i === 2) send('lostpointercapture', dx, dy);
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

// Deliberately stall WebKit's snapshot step. Even skipped transitions are
// permitted to invoke the captured update callback later.
async function stallSnapshot(page: Page) {
  const accounts = page.locator('#main a[href="#/accounts"]').first();
  await expect(accounts).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'startViewTransition', { configurable: true, value(update: () => void) {
      document.addEventListener('resume-snapshot', () => update(), { once: true });
      const pending = new Promise(() => {});
      return { ready: pending, finished: pending, skipTransition: () => { document.body.dataset.skipped = 'yes'; } };
    } });
  });
  return accounts;
}

test('a delayed screen cannot replace a newer tab', async ({ page }) => {
  const accounts = await stallSnapshot(page);
  await accounts.evaluate(el => {
    (el as HTMLElement).click();
    document.querySelector<HTMLAnchorElement>('.dock a[href="#/transactions"]')!.click();
  });
  await expect(page.locator('.dock a[aria-current]')).toHaveText('Activity');
  await page.evaluate(() => document.dispatchEvent(new Event('resume-snapshot')));
  await slid(page);
  await expect(page.locator('body')).toHaveAttribute('data-skipped', 'yes');
  await expect(page.locator('.dock a[aria-current]')).toHaveText('Activity');
  await expect(page).toHaveURL(/#\/transactions$/);
});

test('a stalled snapshot releases the destination without waiting for the browser', async ({ page }) => {
  const accounts = await stallSnapshot(page);
  await accounts.click();
  await expect(page.locator('body')).toHaveAttribute('data-skipped', 'yes');
  await slid(page);
  await expect(page.locator('#main h1')).toHaveText('Accounts');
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
