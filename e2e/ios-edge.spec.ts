import { expect, test } from '@playwright/test';
import { exploreSample, openYou, slid } from './helpers';

for (const theme of ['light', 'dark'] as const) {
  test(`installed iPhone keeps the status area stable in ${theme} mode`, async ({ page }) => {
    await page.setViewportSize({ width: 402, height: 874 });
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
    await exploreSample(page);
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
    await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'black-translucent');
    await page.addStyleTag({ content: ':root { --safe-top: 62px !important; }' });
    await expect(page.locator('#splash')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const canvas = theme === 'light' ? 'rgb(244, 245, 249)' : 'rgb(14, 16, 23)';
    await expect(page.locator('html')).toHaveCSS('background-color', canvas);
    await expect(page.locator('body')).toHaveCSS('background-color', canvas);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement, '::after').content)).toBe('none');
    const strip = () => page.screenshot({ clip: { x: 0, y: 0, width: 402, height: 62 } });
    // Resizing after setup can leave Home scrolled; compare frames from the top.
    await page.locator('#main').evaluate(el => { el.scrollTop = 0; });
    await expect(page.locator('.status-strip')).toHaveCount(0);
    const home = await strip();
    // The page runs under the status bar; its content starts below it.
    expect((await page.locator('#main').boundingBox())!.y).toBe(0);
    await expect(page.locator('#main')).toHaveCSS('padding-top', '62px');
    const you = await openYou(page);
    await expect(you).toHaveCSS('transform', 'none');
    expect((await you.boundingBox())!.y).toBe(0);
    expect((await you.getByRole('button', { name: 'Done' }).boundingBox())!.y).toBeGreaterThanOrEqual(62);
    expect((await strip()).equals(home)).toBe(true);
    await you.getByRole('link', { name: /^Accounts/ }).click();
    await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
    await expect(you).toBeHidden();
    await slid(page);
    expect((await strip()).equals(home)).toBe(true);
    await expect(page.locator('.dock')).toHaveCount(0);
    await page.goBack();
    await you.getByRole('button', { name: 'Done' }).click();
    await expect(you).toBeHidden();
    await page.locator('.dock [data-add]').click();
    await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
    const entry = page.getByRole('dialog');
    await expect(entry).toHaveCSS('transform', 'none');
    // The mobile keypad fills the screen. Its safe inset must stay fixed during keyboard pans.
    const backdrop = page.locator('[data-entry-backdrop]');
    expect(await backdrop.boundingBox()).toMatchObject({ x: 0, y: 0, width: 402, height: 874 });
    const keypadInset = await strip();
    // Compare every status-area pixel with the dark edge of the keypad gradient.
    const reference = await page.addStyleTag({ content:
      '[data-entry=form]::after { content:""; position:absolute; inset:0 0 auto; height:62px; background:#15102e; z-index:9999 }'
    });
    expect((await strip()).equals(keypadInset)).toBe(true);
    await reference.evaluate(el => { el.parentNode?.removeChild(el); });
    for (const mode of ['Income', 'Transfer', 'Expense']) {
      await entry.locator('.bar').getByText(mode, { exact: true }).click();
      await expect(entry.locator('.ledger-pad')).toHaveAttribute('data-mode', mode.toLowerCase());
      expect((await strip()).equals(keypadInset), mode).toBe(true);
      expect((await entry.locator('.bar').boundingBox())!.y).toBeGreaterThanOrEqual(62);
    }
    if (theme === 'light') expect(keypadInset.equals(home)).toBe(false);
    else await expect(backdrop).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    // Pan only the visual viewport. The dimming must stay attached to the layout viewport.
    await page.evaluate(() => {
      Object.defineProperty(visualViewport!, 'offsetTop', { configurable: true, value: 26 });
      visualViewport!.dispatchEvent(new Event('scroll'));
    });
    await expect(page.locator('[data-sheet-viewport]')).toHaveCSS('top', '26px');
    expect((await strip()).equals(keypadInset)).toBe(true);
    await page.setViewportSize({ width: 402, height: 510 });
    await expect(entry).toHaveCSS('padding-top', '62px');
    expect((await entry.boundingBox())!.y).toBe(0);
    expect((await strip()).equals(keypadInset)).toBe(true);
    await page.evaluate(() => {
      Reflect.deleteProperty(visualViewport!, 'offsetTop');
      visualViewport!.dispatchEvent(new Event('scroll'));
    });
    await page.setViewportSize({ width: 402, height: 874 });
    await expect(entry).toHaveCSS('padding-top', '62px');
    expect((await strip()).equals(keypadInset)).toBe(true);
    await entry.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(entry).toBeHidden();
    expect((await strip()).equals(home)).toBe(true);
  });
}

// iOS gives a home-screen app that draws under the status bar a page box short by the status bar
// (WebKit 301994, the "chin gap"), and a window height that flips between short and full. The
// installed app is sized by 100vh, the full screen there, and everything pinned to the bottom is
// placed from the top by that height. Chromium can't make the page box short, so this checks that
// the rules apply and place things by 100vh, with the window height faked to flip.
for (const flip of [false, true]) {
  test(`the installed iOS app is sized by 100vh${flip ? ' while the window height flips' : ''}`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, screen: { width: 402, height: 874 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.addInitScript((flipping) => {
      Object.defineProperty(navigator, 'standalone', { get: () => true });
      if (flipping) Object.defineProperty(window, 'innerHeight', { get: () => 812, configurable: true });
    }, flip);
    await exploreSample(page);
    await expect(page.locator('html')).toHaveAttribute('data-ios-app', '');
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).height)).toBe('874px');
    expect((await page.locator('#root').boundingBox())!.height).toBe(874);
    const dock = (await page.locator('nav.dock').boundingBox())!;
    expect(dock).toMatchObject({ x: 20, width: 362, height: 62 });
    expect(dock.y + dock.height).toBe(874 - 14);
    await page.locator('.dock [data-add]').click();
    await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
    const overlay = (await page.locator('[data-overlay]').boundingBox())!;
    expect(overlay.y + overlay.height).toBe(874);
    await expect(page.getByRole('dialog')).toHaveCSS('transform', 'none');
    const sheet = (await page.getByRole('dialog').boundingBox())!;
    expect(Math.round(sheet.y + sheet.height)).toBeLessThanOrEqual(874);
    expect(Math.round(sheet.y + sheet.height)).toBeGreaterThan(812);
    await ctx.close();
  });
}

test('a browser tab is left alone', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 812 }, screen: { width: 402, height: 874 } });
  const page = await ctx.newPage();
  await exploreSample(page);
  await expect(page.locator('html')).not.toHaveAttribute('data-ios-app', /.*/);
  await ctx.close();
});

test('Home and Activity paint scrolling content through the entire status inset', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await exploreSample(page);
  await page.addStyleTag({ content: ':root { --safe-top: 62px !important; }' });
  await expect(page.locator('#splash')).toHaveCount(0);
  const main = page.locator('#main');
  for (const title of ['Home', 'Activity']) {
    if (title === 'Activity') await page.locator('.dock a[href="#/transactions"]').click();
    await expect(main.getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(main.locator(':scope > *').first()).toHaveCSS('transform', 'none');
    // Compare identical pixels from a scrolling pattern at rest and at the very top.
    // A solid, tinted or blurred layer over the safe area must all fail this check.
    await main.evaluate(el => {
      const target = document.createElement('div');
      target.dataset.edgeSample = '';
      target.style.cssText = 'height:320px;background:repeating-linear-gradient(90deg,#614586 0 8px,#97dcca 8px 16px)';
      el.prepend(target);
      el.scrollTop = 0;
    });
    const sample = (y: number) => page.screenshot({ clip: { x: 20, y, width: 360, height: 62 } });
    const reference = await sample(160);
    await main.evaluate(el => { el.scrollTop = 150; });
    await expect(main).toHaveJSProperty('scrollTop', 150);
    expect((await sample(0)).equals(reference), title).toBe(true);
    await main.evaluate(el => { el.querySelector('[data-edge-sample]')!.remove(); el.scrollTop = 0; });
  }
});
