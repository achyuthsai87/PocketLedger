import { expect, test, type Page } from '@playwright/test';
import { exploreSample } from './helpers';

const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name, exact: true });
const radio = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });

test('Goals keeps its own position and a repeat tab tap resets it without navigating', async ({ page }) => {
  await exploreSample(page);
  await page.setViewportSize({ width: 390, height: 300 });
  await tab(page, 'Planning').click();
  await expect(radio(page, 'Budgets')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#main > div').first()).toHaveCSS('transform', 'none');
  await expect(page.locator('#main')).toHaveJSProperty('scrollTop', 0);
  await radio(page, 'Goals').click();
  await expect(page.getByRole('button', { name: 'New goal' }).first()).toBeVisible();
  const main = page.locator('#main');
  const top = () => main.evaluate(el => el.scrollTop);
  await expect(main.locator(':scope > div').first()).toHaveCSS('transform', 'none');
  await main.evaluate(async el => {
    await document.fonts.ready;
    el.scrollTop = 65;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const before = await top();
  expect(before).toBeGreaterThan(40);
  await tab(page, 'Activity').click();
  await expect(page.getByRole('searchbox')).toBeVisible();
  await tab(page, 'Planning').click();
  await expect(radio(page, 'Goals')).toHaveAttribute('aria-checked', 'true');
  // Wait before tapping so Playwright does not recenter the moving selector.
  await expect(main.locator(':scope > div').first()).toHaveCSS('transform', 'none');
  await expect.poll(async () => Math.abs(await top() - before)).toBeLessThanOrEqual(1);
  await radio(page, 'Budgets').click();
  await expect.poll(top).toBe(0);
  await radio(page, 'Goals').click();
  await expect.poll(async () => Math.abs(await top() - before)).toBeLessThanOrEqual(1);
  const key = await page.evaluate(() => history.state.key);
  await tab(page, 'Planning').click();
  await expect.poll(top).toBe(0);
  expect(await page.evaluate(() => history.state.key)).toBe(key);
  await tab(page, 'Home').click();
  await tab(page, 'Planning').click();
  await expect(radio(page, 'Goals')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(top).toBe(0);
});

test('search and filters survive a tab switch and reload, but stay out of URLs and new sessions', async ({ page }) => {
  await exploreSample(page);
  await tab(page, 'Activity').click();
  const search = page.getByRole('searchbox');
  await search.fill('sample');
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByRole('group',{name:'Type',exact:true}).getByRole('button',{name:'Spending'}).click();
  await page.getByLabel('Minimum amount').fill('12.50');
  await page.getByRole('button', { name: /^Show \d+ transactions?$/ }).click();
  await tab(page, 'Home').click();
  await tab(page, 'Activity').click();
  await expect(search).toHaveValue('sample');
  await expect(page).toHaveURL(/#\/transactions$/);
  await page.reload();
  await expect(search).toHaveValue('sample');
  await expect(page.locator('.activity-types').getByRole('button',{name:'Spending'})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('button', { name: /^Filters, 1 on$/ }).click();
  await expect(page.getByRole('group',{name:'Type',exact:true}).getByRole('button',{name:'Spending'})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByLabel('Minimum amount')).toHaveValue('12.50');
  const fresh = await page.context().newPage();
  await fresh.goto('/#/transactions');
  await expect(fresh.getByRole('searchbox')).toHaveValue('');
  await fresh.getByRole('button',{name:'Filters',exact:true}).click();
  await expect(fresh.getByRole('group',{name:'Type',exact:true}).getByRole('button',{name:'All',exact:true})).toHaveAttribute('aria-pressed','true');
});

test('Analytics remembers Insights and its report period independently of Home', async ({ page }) => {
  await exploreSample(page);
  await tab(page, 'Analytics').click();
  await page.getByRole('button',{name:'Filters and reports'}).click();
  await page.getByRole('button',{name:'Other date ranges'}).click();
  const picker = page.getByRole('button', { name: /^Change period/ });
  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  await picker.click();
  await radio(page, 'Week').click();
  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await radio(page, 'Insights').click();
  await tab(page, 'Home').click();
  await expect(page.getByRole('heading', { name: 'Safe to spend' })).toBeVisible();
  await tab(page, 'Analytics').click();
  await expect(radio(page, 'Insights')).toHaveAttribute('aria-checked', 'true');
  await radio(page, 'Overview').click();
  await page.getByRole('button',{name:'Filters and reports'}).click();
  await page.getByRole('button',{name:'Other date ranges'}).click();
  await picker.click();
  await expect(radio(page, 'Week')).toHaveAttribute('aria-checked', 'true');
});

test('dock slide previews before release, snaps across Add and follows horizontal position outside the bar', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await exploreSample(page);
  const dock = page.locator('.dock');
  const point = (selector: string) => dock.locator(selector).evaluate(el => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  const home = await point('a:first-child');
  const analytics = await point('a:nth-child(4)');
  const add = await point('button');
  const bounds = (await dock.boundingBox())!;
  expect(bounds).toMatchObject({ x: 14, width: 374, height: 64 });
  expect(add.x).toBeCloseTo(201, 0);
  expect(add.y).toBeCloseTo(bounds.y + 18, 0);
  expect(await dock.evaluate(el => getComputedStyle(el, "::before").height)).toBe("52px");
  await page.mouse.move(home.x, home.y);
  await page.mouse.down();
  await page.mouse.move(analytics.x, analytics.y, { steps: 8 });
  await expect(dock.locator('[data-preview]')).toHaveText('Analytics');
  await expect(dock.locator('[aria-current]')).toHaveText('Home');
  await page.mouse.up();
  await expect(dock.locator('[aria-current]')).toHaveText('Analytics');
  expect(await dock.locator('button').boundingBox()).toMatchObject({width:56,height:56});
  for (const [end, label] of [[add,'Activity'],[{x:home.x,y:home.y-100},'Home']] as const) {
    await page.mouse.move(analytics.x, analytics.y);
    await page.mouse.down();
    await page.mouse.move(home.x, home.y, { steps: 5 });
    await page.mouse.move(end.x, end.y);
    await page.mouse.up();
    await expect(dock.locator('[data-preview]')).toHaveCount(0);
    await expect(dock.locator('[aria-current]')).toHaveText(label);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await dock.locator('button').click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('dock holds its size and a burst of moves paints only the latest position', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await exploreSample(page);
  const dock = page.locator('.dock');
  const home = dock.locator('a').first();
  await home.evaluate(el => el.addEventListener('pointerdown', event => {
    el.setAttribute('data-test-pointer', String((event as PointerEvent).pointerId));
  }, { once: true }));
  await home.hover();
  await page.mouse.down();
  await expect.poll(() => dock.evaluate(el =>
    new DOMMatrix(getComputedStyle(el, '::before').transform).a
  )).toBe(1);
  const writes = await dock.evaluate(async el => {
    const source = el.querySelector('a')!;
    const pointerId = Number(source.getAttribute('data-test-pointer'));
    const rect = source.getBoundingClientRect();
    let painted = 0;
    const observer = new MutationObserver(records => { painted += records.length; });
    observer.observe(el, { attributes: true, attributeFilter: ['style'] });
    for (let i = 1; i <= 120; i++) {
      source.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, pointerId, clientY: rect.y + 20,
        clientX: rect.x + rect.width * (0.5 + i / 80),
      }));
    }
    const synchronous = observer.takeRecords().length;
    await new Promise(requestAnimationFrame);
    painted += observer.takeRecords().length;
    observer.disconnect();
    return { synchronous, painted, offset: parseFloat(el.style.getPropertyValue('--slide')) };
  });
  expect(writes.synchronous).toBe(0);
  expect(writes.painted).toBe(1);
  expect(writes.offset).toBeCloseTo(150, 0);
  await page.mouse.up();
  await expect(dock).not.toHaveAttribute('data-sliding');
  await expect(dock.locator('[aria-current]')).toHaveText('Home');
});

test('Analytics period grid defers changes and restores the chosen quarter',async({page})=>{
  await page.clock.setFixedTime(new Date('2027-02-10T12:00:00'));
  await page.setViewportSize({width:320,height:660});
  await exploreSample(page);
  await tab(page,'Analytics').click();
  const period=page.getByRole('button',{name:/Choose period/});
  const sheet=page.getByRole('dialog',{name:'Choose period'});
  const button=(name:string)=>sheet.getByRole('button',{name,exact:true});
  await period.click();
  await expect(button('Mar')).toBeDisabled();
  await button('Quarter').click();
  await expect(button('Q2')).toBeDisabled();
  await button('Previous year').click();
  await button('Q3').click();
  await page.keyboard.press('Escape');
  await expect(period).toContainText('Feb 2027');
  await period.click();
  await button('Year').click();
  await button('2026').click();
  await button('Quarter').click();
  await button('Q3').click();
  await button('Show Q3 2026').click();
  await expect(period).toContainText('Q3 2026');
  await period.click();
  await expect(button('Q3')).toHaveAttribute('aria-pressed','true');
});
