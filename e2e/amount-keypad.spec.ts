import { expect, test } from '@playwright/test';
import { exploreSample, openAdd } from './helpers';

test('amount keypad previews, cancels and commits inside a transaction', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  await exploreSample(page);
  await openAdd(page);
  const amount = page.getByLabel('Amount',{exact:true});
  await amount.click();
  const pad = page.getByRole('dialog',{name:'Enter Amount'});
  const key = (name:string) => pad.getByRole('button',{name,exact:true}).click();
  for (const k of '12.5×2+1') await key(k);
  await expect(pad.getByText('$26.00')).toBeVisible();
  await key('Set Amount');
  await expect(amount).toHaveValue('26.00');
  await amount.click();
  await key('÷');
  await key('0');
  await expect(pad.getByRole('button',{name:'Set Amount'})).toBeDisabled();
  await key('Cancel');
  await expect(amount).toHaveValue('26.00');
  await amount.click();
  await key('3');
  await key('Set Amount');
  await expect(amount).toHaveValue('3.00');
});

test('the same calculator works in activity filters and budget limits', async ({page}) => {
  await page.setViewportSize({width:360,height:740});
  await exploreSample(page);
  const nav = page.getByRole('navigation',{name:'Main'}).last();
  const pad = page.getByRole('dialog',{name:'Enter Amount'});
  await nav.getByRole('link',{name:'Activity'}).click();
  await page.getByRole('button',{name:/^Filters/}).click();
  const min = page.getByLabel('Minimum amount');
  await min.click();
  await pad.getByRole('button',{name:'5',exact:true}).click();
  await pad.getByRole('button',{name:'Set Amount'}).click();
  await expect(min).toHaveValue('5.00');
  await page.getByRole('button',{name:/^Show .*transaction/}).click();
  await nav.getByRole('link',{name:'Planning'}).click();
  await page.getByRole('button',{name:'New budget'}).first().click();
  const limit = page.getByLabel('Monthly limit',{exact:true});
  await limit.click();
  await page.keyboard.type('120/3');
  await pad.getByRole('button',{name:'Set Amount'}).click();
  await expect(limit).toHaveValue('40.00');
});
