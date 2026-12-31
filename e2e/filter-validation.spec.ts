import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('Activity validates filters and restores the period on dismissal', async ({page}) => {
  await exploreSample(page);
  await page.goto('/#/transactions');
  const open = page.getByRole('button',{name:'Filters',exact:true});
  await open.click();
  const sheet = page.getByRole('dialog');
  const min = sheet.getByLabel('Minimum amount');
  await min.fill('1..2');
  await expect(sheet.getByText('Check filters')).toBeDisabled();
  await min.fill('10');
  await sheet.getByLabel('Maximum amount').fill('5');
  await expect(sheet.getByText('Maximum must be at least the minimum.')).toBeVisible();
  await sheet.getByLabel('Maximum amount').fill('10');
  await expect(sheet.getByText(/^Show .*transaction/)).toBeEnabled();
  await sheet.getByText('Custom',{exact:true}).click();
  await sheet.getByLabel('From date').fill('2026-12-31');
  await sheet.getByLabel('To date').fill('2026-12-01');
  await expect(sheet.getByText('Check filters')).toBeDisabled();
  await sheet.getByText('Done',{exact:true}).click();
  await expect(open).toBeVisible();
});

test('main tabs align profile controls on wide screens', async ({page}) => {
  await page.setViewportSize({width:768,height:960});
  await exploreSample(page);
  const avatar = page.locator('#main [data-avatar]').first();
  const edge = () => avatar.evaluate(el=>el.getBoundingClientRect().right);
  const right = await edge();
  for (const [route,name] of [['transactions','Activity'],['analytics','Analytics'],['budget','Planning']] as const) {
    await page.goto('/#/'+route);
    await page.getByRole('heading',{name,exact:true}).first().waitFor();
    await expect.poll(edge).toBeCloseTo(right,0);
  }
});
