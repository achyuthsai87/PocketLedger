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
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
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

test('Analytics keeps the status area clear and replaces the dashboard on tab changes', async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await page.goto('/#/analytics');
  await page.addStyleTag({content: ':root { --safe-top: 62px !important; }'});
  const main = page.locator('#main');
  const strip = () => page.screenshot({clip:{x:0,y:0,width:390,height:61}, animations:'disabled'});
  await expect(page.locator('.ana-header')).toBeVisible();
  const blank = await strip();
  await main.evaluate(el => { el.scrollTop = 235; });
  await expect(main).toHaveJSProperty('scrollTop',235);
  expect((await strip()).equals(blank)).toBe(true);
  await page.getByRole('button',{name:'Open net worth'}).click();
  await expect(main).toHaveJSProperty('scrollTop',0);
  for (const name of ['Net worth','Trends','Overview','Net worth']) {
    await page.getByRole('radio',{name,exact:true}).click();
    await expect(page.locator('.analysis-view')).toHaveCount(1);
    await expect(page.getByRole('button',{name:'Open net worth'})).toHaveCount(name === 'Overview' ? 1 : 0);
  }
});

test('Main tabs share a right-aligned profile opening the same settings sheet', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await exploreSample(page);
  await page.addStyleTag({content: ':root { --safe-top: 62px !important; }'});
  for (const path of ['/', '/transactions', '/analytics', '/budget']) {
    await page.goto('/#' + path);
    const main = page.locator('#main');
    const profile = main.getByRole('button', {name: 'Profile and settings'});
    await expect(profile).toBeVisible();
    for (const width of [320, 390]) {
      await page.setViewportSize({width, height:844});
      await expect.poll(() => profile.evaluate(el => {
        const box = el.getBoundingClientRect();
        return [box.width, box.height, Math.round(box.y), Math.round(innerWidth - box.right)];
      })).toEqual([40,40,74,width === 320 ? 13 : 18]);
      expect(await main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await profile.click();
    const sheet = page.getByRole('dialog', {name:'More'});
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button',{name:'Done',exact:true}).click();
    await expect(sheet).toBeHidden();
  }
});

test('Dock clears each main screen with a home indicator and increased text size', async ({page}) => {
  await page.setViewportSize({width: 375, height: 740});
  await exploreSample(page);
  await page.addStyleTag({content: ':root { --dock-inset: 34px; --safe-top: 54px; font-size: 18px; }'});
  for (const title of ['Home', 'Activity', 'Analytics', 'Planning']) {
    const dock = page.locator('.dock');
    await dock.getByRole('link', {name:title,exact:true}).click();
    const main = page.locator('#main');
    await expect(main.getByRole('heading', {name:title,exact:true})).toBeVisible();
    await main.evaluate(el => { el.scrollTop = el.scrollHeight; });
    const area = (await main.boundingBox())!;
    const bar = (await dock.boundingBox())!;
    expect(area.y + area.height).toBeLessThanOrEqual(bar.y - 8);
    expect(await main.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
});
