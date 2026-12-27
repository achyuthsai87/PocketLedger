import { dismissPopup, exploreSample, openYou, setUpLedger, slid } from './helpers';
import { expect, test, type Page } from '@playwright/test';

/**
 * On a very short screen a toast sits over the list, so Playwright would scroll the row it taps out
 * from under it, and that scroll is (rightly) remembered. Clear toasts before measuring.
 */
async function dismissToasts(page: Page) {
  const toasts = page.getByRole('button', { name: /^Dismiss: / });
  // A notice can expire between count and click, leaving the click waiting for
  // a replacement that never appears. Wait for expiry without moving focus.
  await expect(toasts).toHaveCount(0, { timeout: 10_000 });
}

/**
 * Scroll the list so its first account row sits just below the pinned header. Starting from a
 * row already on screen, the tap needs no scrolling of its own, so "where you were" stays put.
 */
async function scrollToFirstRow(page: Page) {
  await dismissToasts(page);
  await page.locator('#main a[href^="#/accounts/"]').first().evaluate((a) => {
    const main = document.getElementById('main')!;
    const header = main.querySelector('.detail-bar')!.getBoundingClientRect();
    main.scrollTo(0, main.scrollTop + a.getBoundingClientRect().top - header.bottom - 2);
  });
}


/** Leave a screen scrolled down, visit another tab, come back: it stays where it was. */
test('a screen keeps its scroll position when you leave and return', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 600 }); // short enough that Home scrolls
  await exploreSample(page);
  await expect(page.getByRole('heading', { name: 'Safe to spend' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  const top = () => page.evaluate(() => document.getElementById('main')!.scrollTop);
  const recent = page.getByRole('heading', { name: 'Recent transactions', exact: true });
  // Wait for the list and fonts before measuring. WebKit on the iPhone
  // profile can report 249 for 250 CSS pixels. Chromium must be exact.
  const tolerance = browserName === 'webkit' ? 1 : 0;
  await recent.waitFor();
  await page.evaluate(async () => { await document.fonts.ready; });
  for (const [tab, target] of [['Analytics', 400], ['Planning', 250]] as const) {
    await page.locator('#main').evaluate((main, y) => main.scrollTo(0, y), target);
    await expect.poll(async () => Math.abs(await top() - target)).toBeLessThanOrEqual(tolerance);
    // Let the scroll listener record the change before navigation.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const before = await top();
    expect(Math.abs(before - target)).toBeLessThanOrEqual(tolerance);
    await nav.getByRole('link', { name: tab }).click();
    await expect(page.getByRole('heading', { name: tab, exact: true, level: 1 })).toBeVisible();
    await expect.poll(top).toBe(0);
    await nav.getByRole('link', { name: 'Home' }).click();
    await expect(page).toHaveURL(/#\/$/);
    await recent.waitFor();
    await expect.poll(async () => Math.abs(await top() - before)).toBeLessThanOrEqual(tolerance);
  }
});

test('opening an account page starts at the top, and Back returns to the list where you were', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 220 }); // very short, so the list scrolls
  await exploreSample(page);
  await page.goto('/#/accounts');
  const top = () => page.evaluate(() => document.getElementById('main')!.scrollTop);
  const links = page.locator('#main a[href^="#/accounts/"]');
  await expect(links.first()).toBeVisible();
  await page.waitForTimeout(250); // let the screen finish settling before scrolling it
  const room = await page.evaluate(() => document.getElementById('main')!.scrollHeight - document.getElementById('main')!.clientHeight);
  expect(room).toBeGreaterThan(80);
  await scrollToFirstRow(page);
  await page.waitForTimeout(500); // late layout can nudge the page; note where it settles
  const before = await top();
  expect(before).toBeGreaterThan(40);
  // The dock leaves only part of the row visible on this 220px screen.
  // Tap the visible portion without auto-scrolling the row into alignment.
  const box = await links.first().boundingBox();
  const main = await page.locator('#main').boundingBox();
  if (!box || !main) throw new Error('Account list is missing');
  const bottom = Math.min(box.y + box.height, main.y + main.height);
  expect(bottom).toBeGreaterThan(box.y);
  await page.mouse.click(box.x + box.width / 2, (box.y + bottom) / 2);
  await expect(page).toHaveURL(/#\/accounts\/.+/);
  await expect.poll(top).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL(/#\/accounts$/);
  await expect.poll(top).toBe(before);
});

test('Back and reopening Accounts through You both restore the list', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 220 });
  await exploreSample(page);
  const top = () => page.evaluate(() => document.getElementById('main')!.scrollTop);
  await (await openYou(page)).locator('a[href="#/accounts"]').click();
  await expect(page).toHaveURL(/#\/accounts$/);
  const links = page.locator('#main a[href^="#/accounts/"]');
  await expect(links.first()).toBeVisible();
  await page.waitForTimeout(250);
  await scrollToFirstRow(page);
  await page.waitForTimeout(500);
  const before = await top();
  expect(before).toBeGreaterThan(40);
  // Back retains one forward slot. Reopening a detail must reuse it.
  const length = () => page.evaluate(() => history.length);
  const initial = await length();
  for (const method of ['arrow', 'system', 'arrow']) {
    // A click retried mid-animation can make Playwright center the row before tapping it.
    await slid(page);
    await expect(page.locator('#main')).toHaveCSS('transform', 'none');
    await expect(page.locator('#main > div').first()).toHaveCSS('transform', 'none');
    expect(await top()).toBe(before);
    await links.first().click();
    await expect(page).toHaveURL(/#\/accounts\/.+/);
    await expect.poll(top).toBe(0);
    if (method === 'arrow') await page.getByRole('button', { name: 'Back to Accounts', exact: true }).click();
    else await page.goBack();
    await expect(page).toHaveURL(/#\/accounts$/);
    await expect.poll(top).toBe(before);
    expect(await length()).toBe(initial + 1);
  }
  await page.goBack();
  await expect(page).toHaveURL(/\/(#\/)?$/);
  // Back restores You over the original tab. Re-enter from that panel.
  const restored = page.getByRole('dialog', { name: 'More' });
  await expect(restored).toBeVisible();
  await expect(page.locator('#main')).toHaveAttribute('inert', '');
  await restored.locator('a[href="#/accounts"]').click();
  await expect(page).toHaveURL(/#\/accounts$/);
  await expect.poll(top).toBe(before);
});

test('primary tabs share one history entry and nested sections still go back', async ({ page }) => {
  await exploreSample(page);
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  const length = () => page.evaluate(() => history.length);
  const initial = await length();
  for (const tab of ['Activity', 'Analytics', 'Planning', 'Home']) {
    const link = nav.getByRole('link', { name: tab });
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    expect(await length()).toBe(initial);
  }
  await (await openYou(page)).locator('a[href="#/accounts"]').click();
  await expect(page).toHaveURL(/#\/accounts$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/$/);
});

test('Edit reuses the transaction detail step without moving the list', async ({ page }) => {
  await setUpLedger(page);
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto('/#/transactions');
  const row = page.getByRole('button', { name: /Groceries.*Checking.*85\.40/ });
  await expect(row).toBeVisible();
  await expect(page.locator('#main > div').first()).toHaveCSS('transform', 'none');
  await page.evaluate(async () => { await document.fonts.ready; });
  await dismissToasts(page);
  await row.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await expect(row).toBeInViewport();
  const top = () => page.locator('#main').evaluate(el => el.scrollTop);
  await expect.poll(top).toBeGreaterThan(0);
  const before = await top();
  const key = await page.evaluate(() => history.state?.key);
  await row.click();
  const slot = await page.evaluate(() => matchMedia('(pointer: coarse)').matches ? undefined : 1);
  await expect.poll(() => page.evaluate(() => history.state?.pocketLedgerLayer)).toBe(slot);
  const length = await page.evaluate(() => history.length);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible();
  expect(await page.evaluate(() => history.state?.pocketLedgerLayer)).toBe(slot);
  await dismissPopup(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/transactions$/);
  expect(await page.evaluate(() => history.state?.pocketLedgerLayer)).toBeUndefined();
  expect(await page.evaluate(() => history.state?.key)).toBe(key);
  expect(await page.evaluate(() => history.length)).toBe(length);
  await expect.poll(top).toBe(before);
});

test('Back from a direct account URL replaces the detail with its list', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/accounts');
  const hash = await page.locator('#main a[href^="#/accounts/"]').first().getAttribute('href');
  const direct = await page.context().newPage();
  await direct.goto('/' + hash);
  await expect(direct).toHaveURL(/#\/accounts\/.+/);
  const length = await direct.evaluate(() => history.length);
  await direct.getByRole('button', { name: 'Back to Accounts', exact: true }).click();
  await expect(direct).toHaveURL(/#\/accounts$/);
  expect(await direct.evaluate(() => history.length)).toBe(length);
});

test('switching tabs mid-scroll isolates late movement and saves the last offset', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 600 });
  await exploreSample(page);
  await page.getByRole('heading', { name: 'Recent transactions', exact: true }).waitFor();
  const main = page.locator('#main');
  const top = () => main.evaluate(el => el.scrollTop);
  const outgoing = await main.elementHandle();
  // Switch in the same task, before scroll events can update scroll memory.
  const saved = await outgoing!.evaluate(el => {
    el.scrollTop = 180;
    const y = el.scrollTop;
    document.querySelector<HTMLAnchorElement>('.dock a[href="#/transactions"]')!.click();
    return y;
  });
  expect(saved).toBeGreaterThan(100);
  await expect(page.locator('.dock [aria-current]')).toHaveText('Activity');
  await expect.poll(top).toBe(0);
  // Model another tick from the old scrolling layer after the switch.
  expect(await outgoing!.evaluate(el => {
    el.scrollTop = 320;
    el.dispatchEvent(new Event('scroll'));
    return el.isConnected;
  })).toBe(false);
  expect(await top()).toBe(0);
  await page.locator('.dock a').first().click();
  await expect.poll(async () => Math.abs(await top() - saved)).toBeLessThanOrEqual(1);
});

test('You and Settings remember independent positions through Done, reopen and reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await exploreSample(page);
  const you = await openYou(page);
  const body = you.locator('.overflow-y-auto').first();
  const y = await body.evaluate(el => { el.scrollTop = 140; return el.scrollTop; });
  expect(y).toBeGreaterThan(0);
  await you.getByRole('button', { name: 'Done' }).click();
  await expect(you).toBeHidden();
  await openYou(page);
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBe(y);
  const settings = you.getByRole('link', { name: /^Settings/ });
  await settings.dispatchEvent('click');
  await expect(page.getByRole('button', { name: 'Back to More' })).toBeVisible();
  await slid(page);
  const main = page.locator('#main');
  const before = await main.evaluate(el => {
    el.scrollTop = 210;
    const top = el.scrollTop;
    history.back();
    return top;
  });
  expect(before).toBeGreaterThan(0);
  await expect(you).toBeVisible();
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBe(y);
  await you.getByRole('button', { name: 'Done' }).click();
  await expect(you).toBeHidden();
  await page.reload();
  await openYou(page);
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBe(y);
  await settings.dispatchEvent('click');
  await expect(page.getByRole('button', { name: 'Back to More' })).toBeVisible();
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBe(before);
});

test('Back from a picker restores the scrolled transaction draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 440 });
  await exploreSample(page);
  await page.getByRole('button', { name: 'Add a transaction' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'More details' }).click();
  const body = dialog.locator('.overflow-y-auto').first();
  const before = await body.evaluate(el => { el.scrollTop = 115; return el.scrollTop; });
  expect(before).toBeGreaterThan(0);
  await dialog.getByRole('button', { name: /^Paid from/ }).dispatchEvent('click');
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBe(before);
});
