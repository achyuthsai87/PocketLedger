import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('card plus opens a charge on tap and offers account actions on hold', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await exploreSample(page);
  await page.goto('/#/accounts');
  await page.getByRole('link', { name: /Sample Visa/ }).first().click();
  const plus = page.getByRole('button', { name: 'Add to Sample Visa' });
  await expect(plus).toBeVisible();
  await expect(page.getByRole('button', { name: '30D' })).toHaveAttribute('aria-pressed','true');
  await plus.click();
  await expect(page.getByRole('button',{name:/Paid from.*Sample Visa/})).toBeVisible();
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
  await plus.click({delay:450});
  const actions = page.getByRole('group',{name:'Account actions'});
  await expect(actions.getByRole('button')).toHaveCount(4);
  await actions.getByRole('button',{name:'Refund'}).click();
  await expect(page.getByRole('button',{name:/Refunded to.*Sample Visa/})).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await plus.hover();
  await page.mouse.down();
  await actions.getByRole('button', { name: 'Pay off' }).hover();
  await page.mouse.up();
  await expect(page.getByRole('button', { name: /Pay toward Sample Visa/ })).toBeVisible();
});

test('manual fallback from a card scan keeps the selected card', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/accounts');
  await page.getByRole('link', { name: /Sample Visa/ }).first().click();
  await page.getByRole('button', { name: 'Add to Sample Visa' }).click({ delay: 450 });
  await page.getByRole('group', { name: 'Account actions' }).getByText('Scan receipt').click();
  await page.getByLabel('Read PDF').setInputFiles({
    name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('invalid'),
  });
  await page.getByRole('button', { name: 'Enter manually' }).click();
  await expect(page.getByRole('button', { name: /Paid from.*Sample Visa/ })).toBeVisible();
});
