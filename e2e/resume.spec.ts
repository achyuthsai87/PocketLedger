import { test, expect } from '@playwright/test';
import { exploreSample, openAdd } from './helpers';

test('resume restores only the draft, then discard and save both clear it', async ({ page }) => {
  await exploreSample(page);
  const count = () => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const req = indexedDB.open('pocketledger');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const entries = db.transaction('entries').objectStore('entries').count();
      entries.onsuccess = () => { db.close(); resolve(entries.result); };
    };
  }));
  const before = await count();
  const amount = page.getByLabel('Amount', { exact: true });
  const draft = () => page.evaluate(() => sessionStorage.getItem('pl-entry-draft'));
  await openAdd(page);
  await amount.pressSequentially('1250');
  await page.reload();
  await expect(amount).toHaveValue('12.50');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  expect(await count()).toBe(before);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(amount).toHaveCount(0);
  expect(await draft()).toBeNull();
  const gotIt = page.getByRole('dialog', { name: 'Payment reminder' }).getByRole('button', { name: 'Close', exact: true });
  await page.addLocatorHandler(gotIt, () => gotIt.click());
  await openAdd(page);
  await amount.pressSequentially('2580');
  await page.getByRole('button', { name: /^Paid from/ }).click();
  await page.getByRole('button', { name: /Checking.*USD/ }).first().click();
  await page.getByRole('button', { name: 'All categories', exact: true }).click();
  await page.getByRole('button', { name: 'Groceries', exact: true }).click();
  await expect.poll(draft).toContain('25.80');
  await page.reload();
  await expect(amount).toHaveValue('25.80');
  await page.getByRole('button', { name: /^Save expense/ }).click();
  await expect(amount).toHaveCount(0);
  expect(await draft()).toBeNull();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Safe to spend' })).toBeVisible();
  expect(await count()).toBe(before + 1);
  await expect(amount).toHaveCount(0);
});
