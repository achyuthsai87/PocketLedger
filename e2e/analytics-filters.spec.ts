import { test, expect } from '@playwright/test';
import { addAccount, dismissPopup, exploreSample } from './helpers';

test('filtered totals, merchant detail and saved reports use matching splits', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await exploreSample(page);
  await page.goto('/#/analytics');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Filters and reports').click();
  await button('Filters').click();
  const sheet = page.getByRole('dialog');
  await sheet.getByText('Accounts', { exact: true }).click();
  await sheet.getByLabel('Sample Visa', { exact: true }).check();
  await sheet.getByText('Categories', { exact: true }).click();
  await sheet.getByRole('checkbox', { name: 'Groceries', exact: true }).check();
  await sheet.getByText('Merchants and payers', { exact: true }).click();
  await sheet.getByLabel('Big Box Store', { exact: true }).check();
  await button('Show 1 transaction').click();
  const expense = page.getByRole('button', { name: /Expenses.*42\.00/ });
  await expect(expense).toBeVisible();
  await page.getByRole('radio',{name:'Spending',exact:true}).click();
  await expect(page.locator('.analysis-view')).toBeVisible();
  await page.getByRole('button',{name:/Open filtered report/}).click();
  await expect(expense).toBeVisible();
  await button('Merchants').click();
  await page.getByRole('button', { name: /Big Box Store.*42\.00/ }).click();
  await expect(sheet.getByText('Big Box Store', { exact: true }).first()).toBeVisible();
  await dismissPopup(page);
  await button('Filters and reports').click();
  await button('Saved reports').click();
  await sheet.getByLabel('Report name').fill('Card groceries');
  await button('Save current report').click();
  await button('Clear all').click();
  await page.reload();
  await button('Filters and reports').click();
  await button('Saved reports').click();
  await button('Card groceries').click();
  await expect(expense).toBeVisible();
  await expect(page.getByText('Corner Market', { exact: true })).toHaveCount(0);
  expect(await page.locator('#main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('cash flow and calendar open ledger activity on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await exploreSample(page);
  await page.goto('/#/analytics');
  const chart = page.locator('.analysis-view');
  await chart.getByRole('button', { name: /^Groceries / }).press('Enter');
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Big Box Store').first()).toBeVisible();
  await sheet.getByRole('button', { name: /Big Box Store/ }).first().click();
  const purchase = page.getByRole('dialog', { name: 'Spending', exact: true });
  await expect(purchase.getByRole('heading', { name: 'Big Box Store', exact: true })).toBeVisible();
  await purchase.getByRole('button',{name:'Cancel'}).click();
  await expect(purchase).toBeHidden();
  await sheet.getByText('Done', { exact: true }).click();
  await page.getByRole('radio', { name: 'Spending', exact: true }).click();
  await page.getByRole('button',{name:'Calendar',exact:true}).click();
  await expect(chart.locator('.heat button')).toHaveCount(31);
  await chart.locator('.heat button:enabled').first().click();
  await expect(sheet).toBeVisible();
  await sheet.getByText('Done', { exact: true }).click();
  expect(await page.locator('#main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('visual analytics support narrow screens, legend toggles and touch-style scrubbing',async ({page})=>{
  await page.setViewportSize({width:320,height:740});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await exploreSample(page);
  await page.goto('/#/analytics');
  const view=page.locator('.analysis-view');
  const income=view.locator('.ana-legend button').first();
  await expect(income).toHaveAttribute('aria-pressed','true');
  await income.click();
  await expect(income).toHaveAttribute('aria-pressed','false');
  await income.click();
  for(const name of ['Overview','Net worth','Trends','Insights','Spending']){
    await page.getByRole('radio',{name,exact:true}).click();
    await expect(view.locator('.panel').first()).toBeVisible();
    expect(await page.locator('#main').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
    const charts=view.locator('svg[viewBox^="0 0 320"],.heat,.ana-ratio');
    await expect(charts).toHaveCount(1);
    if(name==='Net worth'){
      await view.getByRole('button',{name:'Assets',exact:true}).click();
      await expect(view.locator('.panel').first()).toContainText('Assets ·');
      await expect(charts).toHaveCount(1);
    }
    if(name==='Trends'){
      await view.getByRole('button',{name:'3 months'}).click();
      await view.getByLabel('Trend category').selectOption({label:'Groceries'});
      await view.getByRole('button',{name:'6 months'}).click();
      await expect(view.locator('.panel').first()).toContainText('Groceries');
    }
    if(name==='Insights'){
      await view.locator('.ana-trace [role=button]').first().click();
      const payments=page.getByRole('dialog',{name:/Payments/});
      await expect(payments).toContainText('Projected end-of-day cash');
      await payments.getByText('Done',{exact:true}).click();
    }
  }
  await view.getByRole('button',{name:'Pace',exact:true}).click();
  await expect(view.locator('svg[viewBox^="0 0 320"]')).toHaveCount(1);
  const trace=view.locator('.ana-trace svg').first();
  await trace.scrollIntoViewIfNeeded();
  const rect=(await trace.boundingBox())!;
  await page.mouse.move(rect.x+20,rect.y+40);
  await page.mouse.down();
  await page.mouse.move(rect.x+rect.width/2,rect.y+40,{steps:5});
  await expect(view.locator('.ana-trace output')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('new ledger shows a balance split without inventing a trend', async ({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00'));
  await page.goto('/');
  await page.getByRole('radio',{name:/Together/}).check();
  await page.getByLabel('First currency').selectOption('USD');
  await page.getByLabel('Other currencies').selectOption('INR');
  await page.getByRole('button',{name:'Add my first account'}).click();
  await addAccount(page,{type:'checking',name:'Checking',amount:'100'});
  await page.goto('/#/analytics');
  await page.getByRole('radio',{name:'Net worth',exact:true}).click();
  await expect(page.locator('.worth-snapshot')).toContainText('100.00');
  await expect(page.locator('.ana-ratio i').first()).toHaveCSS('width',/^[1-9]/);
  await expect(page.locator('.analysis-view .ana-trace')).toHaveCount(0);
});

test('Analytics hierarchy separates monthly flows, balances and report navigation',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await exploreSample(page);
  await page.goto('/#/analytics');
  const chart=page.locator('.analysis-view');
  const sheet=page.getByRole('dialog');
  for(const kind of ['Income','Spending']){
    await chart.getByRole('button',{name:new RegExp('^'+kind+' · December')}).click();
    await expect(sheet).toContainText(kind+' · December');
    if(kind==='Spending') await expect(sheet).toContainText('Big Box Store');
    else await expect(sheet).not.toContainText('Big Box Store');
    await sheet.getByText('Done',{exact:true}).click();
  }
  await page.getByRole('radio',{name:'Net worth',exact:true}).click();
  await chart.getByRole('button',{name:'Liabilities',exact:true}).click();
  await chart.locator('.ana-trace [role=button]').first().click();
  await expect(sheet).toContainText('Assets ·');
  await expect(sheet).toContainText('Liabilities ·');
  await expect(sheet).toContainText('Sample Visa');
  await sheet.getByRole('button',{name:/Sample Visa/}).click();
  await expect(page).toHaveURL(/accounts\//);
  await page.getByRole('button',{name:'Back to Analytics'}).click();
  await expect(sheet).toContainText('Sample Visa');
  await sheet.getByText('Done',{exact:true}).click();
  await page.getByText('More reports',{exact:true}).click();
  await expect(chart).toHaveCount(0);
  await page.getByRole('button',{name:/Back to Net worth/}).click();
  await expect(chart.getByRole('button',{name:'Liabilities',exact:true})).toHaveAttribute('aria-pressed','true');
});

test('Analytics motion tracks tabs, donut detail and balance changes and respects reduced motion',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await exploreSample(page);
  await page.goto('/#/analytics');
  const tabs=page.locator('.ana-tabs');
  const duration=()=>tabs.evaluate(el=>getComputedStyle(el,'::after').transitionDuration);
  await expect.poll(duration).toContain('0.28s');
  await tabs.getByText('Spending',{exact:true}).click();
  await expect.poll(()=>tabs.evaluate(el=>parseFloat(getComputedStyle(el).getPropertyValue('--tab-x')))).toBeGreaterThan(0);
  const ring=page.locator('.ana-donut circle').first();
  await ring.press('Enter');
  await expect(ring).toHaveAttribute('data-picked','true');
  await page.getByRole('dialog').getByText('Done',{exact:true}).click();
  await expect(ring).toHaveAttribute('data-picked','false');
  await tabs.getByText('Net worth',{exact:true}).click();
  const line=page.locator('.ana-trace path[stroke-width="3"]');
  const start=await line.getAttribute('d');
  await page.getByRole('button',{name:'Liabilities',exact:true}).click();
  await expect.poll(()=>line.getAttribute('d')).not.toBe(start);
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect.poll(duration).not.toContain('0.28s');
  await expect(line).toHaveCSS('animation-name','none');
});
