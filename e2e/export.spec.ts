import { test, expect } from '@playwright/test';
import { setUpLedger } from './helpers';

test('every export choice saves a file', async ({ page }) => {
  await setUpLedger(page);
  await page.goto('/#/backup?section=export');
  const kind = page.getByLabel('What to export');
  const save = async (button: string, ext: RegExp) => {
    const dl = page.waitForEvent('download');
    await page.getByRole('button', { name: button }).click();
    const file = await dl;
    expect(file.suggestedFilename()).toMatch(ext);
    expect((await (await import('node:fs')).promises.stat((await file.path())!)).size).toBeGreaterThan(100);
  };
  await page.getByLabel('Password (at least 8 characters)').fill('correct horse');
  await page.getByLabel('Repeat password').fill('correct horse');
  await save('Encrypt and save', /\.json$/);
  await kind.selectOption('pdf');
  await page.getByLabel('Period').selectOption('this');
  await save('Export statement', /\.pdf$/);
  await kind.selectOption('csv');
  await save('Export CSV', /\.csv$/);
  await kind.selectOption('json');
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save backup' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Save backup' }).click();
  expect((await dl).suggestedFilename()).toMatch(/\.json$/);
});
