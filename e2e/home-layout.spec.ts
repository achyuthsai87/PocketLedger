import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('Home fits three balances and orders the monthly overview before bills and activity', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await exploreSample(page);
  const row = page.getByRole('region', {name:'Account balances'});
  const cards = row.getByRole('link');
  await expect(cards.nth(2)).toBeVisible();
  expect(await row.evaluate(el => el.children[2]!.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1)).toBe(true);
  const main = page.locator('#main');
  await expect(main).toContainText(/Spending overview.*Accounts.*Safe to spend.*Recent transactions.*Income.*Expenses.*Monthly budgets.*Upcoming bills.*Customize Home/s);
  await expect(main.locator('[data-sparkline]')).toBeVisible();
  await page.getByRole('button', {name:'Customize Home'}).click();
  await page.getByRole('checkbox',{name:'Spending overview'}).uncheck();
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.reload();
  await expect(row).toBeVisible();
  await expect(main.locator('[data-sparkline]')).toHaveCount(0);
});

test('Home cards preview a move, cancel safely and keep the chosen order', async ({page}) => {
  await page.setViewportSize({width:375,height:790});
  await exploreSample(page);
  await page.getByRole('button',{name:'Customize Home'}).click();
  const dialog = page.getByRole('dialog',{name:'Customize Home'});
  await expect(dialog).toHaveCSS('transform','none');
  const rows = dialog.locator('[data-sort-row]');
  const grip = rows.first().locator('[data-reorder-handle]');
  const box = (await grip.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await expect(rows.first()).toHaveAttribute('data-lifted','');
  await page.mouse.move(x,y+65,{steps:5});
  await expect(rows.nth(1)).not.toHaveCSS('transform','none');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(rows.first()).toHaveAttribute('data-sort-row','Spending overview');
  await expect(dialog).toBeVisible();
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x,y+68,{steps:6});
  await page.mouse.up();
  await expect(rows.nth(1)).toHaveAttribute('data-sort-row','Spending overview');
  await dialog.getByRole('button',{name:'Done',exact:true}).click();
  await page.reload();
  await page.getByRole('button',{name:'Customize Home'}).click();
  await expect(rows.nth(1)).toHaveAttribute('data-sort-row','Spending overview');
  await dialog.getByRole('button',{name:'Move up Spending overview'}).click();
  await expect(rows.first()).toHaveAttribute('data-sort-row','Spending overview');
});

test('touch drag scrolls the card list without dismissing the sheet', async ({page,browserName}) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium touch injection');
  await page.setViewportSize({width:375,height:560});
  await exploreSample(page);
  await page.getByRole('button',{name:'Customize Home'}).click();
  const dialog = page.getByRole('dialog',{name:'Customize Home'});
  await expect(dialog).toHaveCSS('transform','none');
  const body = dialog.locator('[data-sheet-body]');
  const list = (await body.boundingBox())!;
  const handle = (await dialog.locator('[data-reorder-handle]').first().boundingBox())!;
  const session = await page.context().newCDPSession(page);
  const x = handle.x+20;
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:handle.y+20}]});
  await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:list.y+list.height-8}]});
  await expect.poll(() => body.evaluate(el=>el.scrollTop)).toBeGreaterThan(40);
  await session.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-lifted]')).toHaveCount(0);
  await expect(dialog.locator('[data-sort-row]').first()).toHaveAttribute('data-sort-row','Spending overview');
});

test('Home spending supports keyboard exploration, switching series and privacy', async ({page})=>{
  await page.setViewportSize({width:375,height:812});
  await exploreSample(page);
  const plot = page.locator('[data-sparkline]');
  await expect(plot).toBeVisible();
  const slider = plot.getByRole('slider');
  if (await slider.count()) {
    const latest = await slider.getAttribute('aria-valuetext');
    await slider.press('Home');
    expect(await slider.inputValue()).toBe('0');
    await expect(slider).not.toHaveAttribute('aria-valuetext',latest!);
    await plot.getByRole('button',{name:'Today'}).click();
    await expect(slider).toHaveAttribute('aria-valuetext',latest!);
  }
  await plot.getByRole('button',{name:'Daily'}).click();
  await expect(plot.getByRole('button',{name:'Daily'})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button',{name:'Hide Home amounts'}).click();
  await expect(plot.locator('svg,input')).toHaveCount(0);
  await page.getByRole('button',{name:'Show Home amounts'}).click();
  await expect(plot.locator('svg')).toBeVisible();
});

test('Home opens the selected day and keeps shortcuts in reach', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  const dock = page.getByRole('navigation',{name:'Ledger shortcuts'});
  await expect(dock.getByRole('button',{name:'Scan receipt'})).toBeInViewport();
  const slider = page.getByRole('slider',{name:'Explore spending by day'});
  if (await slider.count()) await slider.press('Home');
  const activity = page.getByRole('button',{name:/View activity for/});
  const title = await activity.innerText();
  await activity.click();
  await expect(page.getByRole('dialog',{name:title.replace(' ›','')})).toBeVisible();
});
