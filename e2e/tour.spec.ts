import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test.use({ storageState: { cookies: [], origins: [] } });

// The first launch shows the optional tour; Skip and Get started both lead to setup, once per device.
test('the first-launch tour walks through, keeps the name and hands over to setup', async ({ page }) => {
  await page.goto('/');
  const tour = page.getByRole('region', { name: 'PocketLedger tour' });
  await expect(tour.getByRole('heading', { name: 'Welcome to PocketLedger' })).toBeVisible();
  await expect(tour.getByRole('button', { name: 'Back' })).toBeHidden();
  await tour.getByRole('button', { name: 'Take the tour' }).click();
  // Screens other than the current one are inert; type once the name screen has settled.
  await expect(tour.locator('section.active #tour-name')).toBeVisible();
  await tour.locator('#tour-name').fill('Sai');
  await tour.getByRole('button', { name: 'Continue' }).click();
  await expect(tour.getByRole('heading', { name: 'Why PocketLedger?' })).toBeVisible();
  await tour.getByRole('button', { name: 'Continue' }).click();
  await expect(tour.getByRole('heading', { name: 'Sai, what can you spend before payday?' })).toBeVisible();
  await tour.getByRole('button', { name: 'Back' }).click();
  await expect(tour.getByRole('heading', { name: 'Why PocketLedger?' })).toBeVisible();
  await expect(tour.getByRole('img', { name: 'Screen 3 of 10' })).toBeVisible();
  await page.keyboard.press('End');
  await expect(tour.getByRole('heading', { name: 'Sync and protect your records' })).toBeVisible();
  await expect(tour.getByRole('button', { name: 'Skip' })).toHaveCount(0);
  await tour.getByRole('button', { name: 'Get started' }).click();
  await expect(tour).toHaveCount(0);
  await expect(page.getByRole('radio', { name: /One currency/ })).toBeVisible();
  // The name went to Settings, and the tour does not come back on reload.
  await expect.poll(() => page.evaluate(() => new Promise<string | undefined>((resolve) => {
    const open = indexedDB.open('pocketledger');
    open.onsuccess = () => {
      const get = open.result.transaction('settings').objectStore('settings').get('app');
      get.onsuccess = () => { resolve(get.result?.ownerName); open.result.close(); };
    };
  }))).toBe('Sai');
  await page.reload();
  await expect(page.getByRole('radio', { name: /One currency/ })).toBeVisible();
  await expect(tour).toHaveCount(0);
  // Setup offers it again.
  await page.getByRole('button', { name: 'Take the tour' }).click();
  await expect(tour.getByRole('button', { name: 'Skip' })).toBeVisible();
  await tour.getByRole('button', { name: 'Skip' }).click();
  await expect(tour).toHaveCount(0);
});

// Someone already set up can see the tour again from Privacy & about.
test('Privacy & about replays the tour', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/about');
  await page.getByRole('button', { name: 'Take the tour' }).click();
  const tour = page.getByRole('region', { name: 'PocketLedger tour' });
  await expect(tour.getByRole('heading', { name: 'Welcome to PocketLedger' })).toBeVisible();
  await tour.getByRole('button', { name: 'Skip' }).click();
  await expect(tour).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Privacy & about' })).toBeVisible();
});
