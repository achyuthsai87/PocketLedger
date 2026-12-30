import {test,expect} from '@playwright/test';
import {exploreSample} from './helpers';

test('Home overview keeps cash guidance visible and switches charts',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await expect(page.getByRole('heading',{name:'Safe to spend'})).toBeInViewport();
  const tabs=page.getByRole('group',{name:'Financial overview'});
  await tabs.getByText('Net worth').click();
  await expect(page.getByText(/Net worth on/)).toBeVisible();
  await tabs.getByText('Cash flow').click();
  await expect(page.locator('.finance-bars button')).toHaveCount(6);
  await page.locator('.finance-bars button').first().click();
  await expect(page.locator('.finance-bars button').first()).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Hide Home amounts'}).click();
  await expect(page.locator('.finance-bars')).toHaveCount(0);
});

test('Trends month selection opens daily activity',async({page})=>{
  await exploreSample(page);
  await page.goto('/#/analytics');
  await page.getByRole('radio',{name:'Trends',exact:true}).click();
  await page.getByText('More reports',{exact:true}).click();
  await page.locator('.finance-bars button').nth(4).click();
  await expect(page.locator('.finance-bars button').nth(4)).toHaveAttribute('aria-pressed','true');
  await page.locator('.day-grid button:enabled').first().click();
  await expect(page.getByRole('dialog',{name:/activity/})).toBeVisible();
});

test('Budget pace and activity selection use ledger data',async({page})=>{
  await exploreSample(page);
  await page.goto('/#/budget');
  await expect(page.getByRole('region',{name:'Budget pace'})).toBeVisible();
  await page.goto('/#/transactions');
  await page.getByRole('button',{name:'Select',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Select transactions'});
  await modal.getByRole('checkbox').first().check();
  await expect(modal).toContainText('1 selected');
});

test('Account history changes the window and restores lifetime',async({page})=>{
  await exploreSample(page);
  await page.getByRole('region',{name:'Account balances'}).getByRole('link').first().click();
  const tabs=page.getByRole('group',{name:'Balance history range'});
  await tabs.getByText('7D').click();
  await expect(tabs.getByText('7D')).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('slider',{name:'Inspect balance history'})).toHaveAttribute('max','6');
  await tabs.getByText('All').click();
  await expect(tabs.getByText('All')).toHaveAttribute('aria-pressed','true');
});
