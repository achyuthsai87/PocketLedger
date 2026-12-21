import { expect, test, type Page } from '@playwright/test';
import { dismissPopup, exploreSample, openYou, slid, watchSlides } from './helpers';

// Back returns to the screen you came from, never to a fixed parent you didn't visit.
const path = (page: Page) => new URL(page.url()).hash.replace(/^#/, '').split('?')[0];
const back = (page: Page, label: string) => page.getByRole('button', { name: `Back to ${label}`, exact: true }).click();

test.beforeEach(async ({ page }) => { await exploreSample(page); });

test('screens opened from the You sheet go back to it, both with the arrow and the browser', async ({ page }) => {
  await page.goto('/#/analytics');
  for (const link of ['Backup & sync', 'Credit cards', 'Settings', 'Payoff planner']) {
    const sheet = await openYou(page);
    await sheet.getByRole('link', { name: new RegExp(`^${link}`) }).click();
    await expect(page.getByRole('dialog', { name: 'You' })).toBeHidden();
    await back(page, 'You');
    await expect.poll(() => path(page)).toBe('/analytics');
    await expect(page.getByRole('dialog', { name: 'You' })).toBeVisible();
    await dismissPopup(page);
    await expect(page.getByRole('dialog', { name: 'You' })).toBeHidden();
    await expect.poll(() => path(page)).toBe('/analytics');
  }
});

test('a card opened from Credit cards goes back to Credit cards', async ({ page }) => {
  await page.goto('/#/cards');
  await page.locator('#main a[href^="#/accounts/"]').first().click();
  await expect.poll(() => path(page)).toMatch(/^\/accounts\/.+/);
  await back(page, 'Credit cards');
  await expect.poll(() => path(page)).toBe('/cards');
});

test('the planner opened from Debt goes back to Debt, then Debt to the screen before', async ({ page }) => {
  await page.goto('/#/analytics');
  await page.goto('/#/debt');
  await page.getByRole('link', { name: /Payoff planner/ }).click();
  await expect.poll(() => path(page)).toBe('/planner');
  await back(page, 'Debt');
  await expect.poll(() => path(page)).toBe('/debt');
  await page.locator('#main a[href^="#/accounts/"]').first().click();
  await back(page, 'Debt');
  await expect.poll(() => path(page)).toBe('/debt');
});

test('a direct link with no earlier screen falls back to the parent', async ({ page }) => {
  await page.goto('/#/backup');
  await page.reload();
  await back(page, 'You');
  await expect.poll(() => path(page)).toBe('/more');
});

// Sample setup finishes its database write before Home necessarily paints.
async function readyForEdgeCapture(page: Page) {
  await expect(page.locator('#splash')).toHaveCount(0);
  await expect(page.locator('#main [data-avatar]').first()).toBeVisible();
  // Settle only Home's initial entrance before comparing frames. The You
  // animation and its destination still run normally.
  await page.locator('#main > .page-enter').evaluate(el => {
    for (const animation of el.getAnimations()) animation.finish();
  });
  // Resizing from desktop to phone after setup can anchor the list 59px
  // down. Opening the avatar would then scroll the header into view.
  const main = page.locator('#main');
  await main.evaluate(async el => {
    await document.fonts.ready;
    el.scrollTop = 0;
  });
  await expect(main).toHaveJSProperty('scrollTop', 0);
}

test('You and its destinations keep the status area clear until a page scrolls up beneath it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.addStyleTag({ content: ':root { --safe-top: 59px !important; }' });
  const main = page.locator('#main');
  await expect(main).toHaveCSS('overflow-y', 'auto');
  const statusArea = () => page.screenshot({ clip: { x: 0, y: 0, width: 390, height: 59 } });
  await readyForEdgeCapture(page);
  const before = await statusArea();
  const sheet = await openYou(page);
  await expect(main).toHaveAttribute('inert', '');
  await expect(main).toHaveCSS('overflow-y', 'auto');
  await expect(sheet).toHaveCSS('transform', 'none');
  expect((await statusArea()).equals(before), 'You changed the status area').toBe(true);
  expect(await sheet.boundingBox()).toMatchObject({ y: 0, height: 780 });
  expect((await sheet.getByRole('button', { name: 'Done' }).boundingBox())!.y).toBeGreaterThanOrEqual(59);
  // Pages run to the very top of the screen; their content starts below the status bar.
  await expect.poll(() => main.evaluate(el => el.getBoundingClientRect().top)).toBe(0);
  await expect(main).toHaveCSS('padding-top', '59px');
  await sheet.getByRole('link', { name: /^Settings/ }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: 'Back to You' })).toBeVisible();
  await slid(page);
  await main.evaluate(el => { el.scrollTop = 120; });
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect((await main.boundingBox())!.y).toBe(0);
  // The pinned controls stay below the inset without covering scrolling content above them.
  await expect(page.locator('.detail-bar')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('.nav-bar')).toHaveCSS('backdrop-filter', 'none');
  expect((await page.getByRole('button', { name: 'Back to You' }).boundingBox())!.y).toBeGreaterThanOrEqual(59);
  expect((await page.locator('#main h1').boundingBox())!.y).toBeGreaterThanOrEqual(59);
  await main.evaluate(el => { el.scrollTop = 0; });
  await expect(page.locator('.detail-bar')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect((await statusArea()).equals(before), 'Settings at rest changed the status area').toBe(true);
});

test('You leaves the top edge unchanged when iOS reserves its own status bar', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.addStyleTag({ content: ':root { --safe-top: 0px !important; }' });
  const edge = () => page.screenshot({ clip: { x: 0, y: 0, width: 402, height: 8 } });
  await readyForEdgeCapture(page);
  const before = await edge();
  const sheet = await openYou(page);
  await expect(sheet).toHaveCSS('transform', 'none');
  await expect(page.locator('.sheet-backdrop')).toHaveCount(0);
  expect(await sheet.boundingBox()).toMatchObject({ x: 0, y: 0, width: 402, height: 874 });
  expect((await edge()).equals(before), 'You tinted the top edge').toBe(true);
  await sheet.getByRole('link', { name: /^Accounts/ }).click();
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
  await expect(sheet).toBeHidden();
  await slid(page);
  expect((await edge()).equals(before), 'Accounts changed the top edge').toBe(true);
});

// Read the first uncovered frame, before a slow runner can miss the rise.
async function watchDockReturn(page: Page) {
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const dock = document.querySelector<HTMLElement>('.dock');
      if (!dock || document.querySelector('[data-full-screen]')) return;
      observer.disconnect();
      const css = getComputedStyle(dock);
      const offset = new DOMMatrix(css.transform).m42;
      dock.dataset.firstFrame = Number(css.opacity) < 0.1 && offset > 35 ? 'below' : 'already shown';
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  return async () => {
    const dock = page.locator('.dock');
    await expect(dock).toHaveAttribute('data-first-frame', 'below');
    await expect(dock).toHaveCSS('opacity', '1');
    await expect(dock).toHaveCSS('transform', 'none');
  };
}

test('You follows a pull, cancels short pulls and never takes over a scrolled list', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  const sheet = await openYou(page);
  await expect(sheet).toHaveCSS('transform', 'none');
  const pull = (scroll: number, delta: number, cancel = false, duration = 200) => sheet.evaluate((panel, args) => {
    const list = panel.querySelector<HTMLElement>('.overflow-y-auto')!;
    list.scrollTop = args.scroll;
    const dispatch = (type: string, y: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "timeStamp", { value: type === "touchstart" ? 0 : args.duration });
      Object.defineProperty(e, 'touches', { value: [{ clientX: 160, clientY: y }] });
      list.dispatchEvent(e);
      return e.defaultPrevented;
    };
    dispatch('touchstart', 200);
    const captured = dispatch('touchmove', 200 + args.delta);
    const offset = panel.getBoundingClientRect().top;
    dispatch(args.cancel ? 'touchcancel' : 'touchend', 200 + args.delta);
    return { captured, offset };
  }, { scroll, delta, cancel, duration });
  expect(await pull(100, 150)).toEqual({ captured: false, offset: 0 });
  expect(await pull(0, -70)).toEqual({ captured: false, offset: 0 });
  for (const delta of [40, 140]) {
    expect(await pull(0, delta, delta === 140)).toEqual({ captured: true, offset: delta });
    await expect.poll(async () => (await sheet.boundingBox())?.y).toBe(0);
  }
  expect(await pull(0, 60)).toEqual({ captured: true, offset: 60 });
  await expect.poll(async () => (await sheet.boundingBox())?.y).toBe(0);
  const returned = await watchDockReturn(page);
  expect(await pull(0, 150)).toEqual({ captured: true, offset: 150 });
  await expect(sheet).toBeHidden();
  await expect(page.locator('#main')).not.toHaveAttribute('inert', '');
  await returned();
  const reopened = await openYou(page);
  await expect(reopened).toHaveCSS('transform', 'none');
  expect(await pull(0, 60, false, 50)).toEqual({ captured: true, offset: 60 });
  await expect(reopened).toBeHidden();
});

test('Activity stays covered while You pushes a screen and returns via browser Back', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.goto('/#/transactions');
  const you = await openYou(page);
  await expect(you).toHaveCSS('transform', 'none');
  await page.evaluate(() => {
    const root = document.documentElement;
    root.dataset.watchTab = 'true';
    const sample = () => {
      if (!root.dataset.watchTab) return;
      const main = document.getElementById('main')!;
      if (main.scrollWidth > main.clientWidth + 1 || root.scrollWidth > innerWidth + 1) {
        root.dataset.overflowed = 'true';
      }
      const panel = document.querySelector('[data-full-screen] [role=dialog]');
      const box = panel?.getBoundingClientRect();
      const outgoing = document.querySelector('[data-outgoing=sheet] > [role=dialog]');
      if (outgoing && (outgoing.clientHeight !== innerHeight || getComputedStyle(outgoing).boxShadow !== 'none')) {
        root.dataset.shrank = 'true';
      }
      const cover = document.querySelector('[data-cover-tab]');
      const covered = cover && getComputedStyle(cover).backgroundColor === getComputedStyle(document.body).backgroundColor;
      if (document.querySelector('#main [data-avatar]') && !covered &&
        (!box || box.top > 0 || box.left > 0 || box.right < innerWidth || box.bottom < innerHeight)) {
        root.dataset.exposed = 'true';
      }
      requestAnimationFrame(sample);
    };
    sample();
  });
  const slides = await watchSlides(page);
  await you.getByRole('link', { name: /^Accounts/ }).click();
  await expect(you).toBeHidden();
  // The new screen slides in over the old one, as a pushed screen does on iOS.
  await slid(page);
  expect(await slides()).toEqual(['forward']);
  await page.goBack();
  await expect(you).toBeVisible();
  await expect(you).toHaveCSS('transform', 'none');
  await expect(page.locator('[data-cover-tab]')).toHaveCount(0);
  await page.evaluate(() => { delete document.documentElement.dataset.watchTab; });
  await expect(page.locator('html')).not.toHaveAttribute('data-exposed', 'true');
  await expect(page.locator('html')).not.toHaveAttribute('data-shrank', 'true');
  await expect(page.locator('html')).not.toHaveAttribute('data-overflowed', 'true');
  await you.getByRole('button', { name: 'Done' }).click();
  await expect(you).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Activity', exact: true })).toBeVisible();
});

// The iPhone edge swipe (a browser Back) is animated by the system; the app slides only for its arrow.
test('only the Back arrow slides the page; a system Back does not slide it again', async ({ page }) => {
  await page.goto('/#/accounts');
  const slides = await watchSlides(page);
  await page.locator('#main a[href^="#/accounts/"]').first().click();
  await expect.poll(() => path(page)).toMatch(/^\/accounts\/.+/);
  await slid(page);
  expect(await slides()).toEqual(['forward']);
  await page.goBack();
  await expect.poll(() => path(page)).toBe('/accounts');
  await slid(page);
  expect(await slides()).toEqual([]);
  await expect(page.locator('#main')).not.toHaveAttribute('data-travel', /.*/);
  await page.locator('#main a[href^="#/accounts/"]').first().click();
  await expect.poll(() => path(page)).toMatch(/^\/accounts\/.+/);
  await slid(page);
  expect(await slides()).toEqual(['forward']);
  await back(page, 'Accounts');
  await expect.poll(() => path(page)).toBe('/accounts');
  await slid(page);
  expect(await slides()).toEqual(['back']);
});

test('fixed detail titles fit between controls above the scrolling page', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.addStyleTag({ content: ':root { --safe-top: 59px !important; }' });
  const main = page.locator('#main');
  const bar = main.locator('.nav-bar');
  const title = bar.locator('.nav-title');
  const checkLayout = async () => {
    await expect(main).toHaveCSS('transform', 'none');
    await expect(main.locator('.page-enter').first()).toHaveCSS('transform', 'none');
    const before = await title.boundingBox();
    await main.evaluate(el => { el.scrollTop = 300; });
    await expect.poll(() => title.boundingBox()).toEqual(before);
    await expect(title).toHaveCSS('opacity', '1');
    const layout = await title.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const back = el.previousElementSibling!.getBoundingClientRect();
      const action = el.nextElementSibling!.querySelector('button')?.getBoundingClientRect();
      return { left: rect.left - back.right, right: (action?.left ?? innerWidth) - rect.right,
        fits: el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight, backTop: back.top };
    });
    expect(layout.left).toBeGreaterThanOrEqual(7);
    expect(layout.right).toBeGreaterThanOrEqual(7);
    expect(layout.backTop).toBeGreaterThanOrEqual(59);
    expect(layout.fits).toBe(true);
  };
  await page.evaluate(() => { location.hash = '/backup'; });
  await page.getByRole('link', { name: /^Google Sheets & Drive/ }).click();
  await expect(main.locator('h1')).toHaveText('Google Sheets & Drive');
  await expect(title).toHaveText('Google Sheets & Drive');
  await slid(page);
  await checkLayout();
  await page.setViewportSize({ width: 320, height: 490 });
  await checkLayout();
  // Exercise wider glyphs even when the local system font fits on one line.
  await title.evaluate(el => { el.style.letterSpacing = '2px'; });
  await checkLayout();
  await bar.getByRole('button', { name: 'Back to Backup' }).click();
  await expect(page).toHaveURL(/#\/backup$/);
  await page.evaluate(() => { location.hash = '/accounts'; });
  await expect(title).toHaveText('Accounts');
  await slid(page);
  await expect(bar.getByRole('button', { name: 'Add' })).toBeVisible();
  await checkLayout();
});

test('detail screens have one way out: the back arrow, which steps back one screen', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.locator('.dock a[href="#/analytics"]').click();
  await expect(page.locator('#main h1')).toHaveText('Analytics');
  const sheet = await openYou(page);
  await sheet.getByRole('link', { name: /^Backup & sync/ }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('link', { name: /^Google Sheets & Drive/ }).click();
  await expect(page.locator('#main h1')).toHaveText('Google Sheets & Drive');
  await expect(page.getByRole('button', { name: 'Close details' })).toHaveCount(0);
  await page.locator('.detail-bar').getByRole('button', { name: /^Back/ }).click();
  await expect(page.locator('#main h1')).toHaveText('Backup & sync');
  await slid(page);
  await expect(page.getByRole('button', { name: 'Close details' })).toHaveCount(0);
});

test('You keeps the dock hidden through nested screens and restores it on dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  const dock = page.locator('.dock');
  await expect(dock).toBeVisible();
  const you = await openYou(page);
  await expect(dock).toHaveCount(0);
  await you.getByRole('link', { name: /^Settings/ }).click();
  await expect(you).toBeHidden();
  await expect(dock).toHaveCount(0);
  await page.getByRole('link', { name: /^App updates/ }).click();
  await expect(page).toHaveURL(/section=updates/);
  await slid(page);
  await expect(dock).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('link', { name: /^App updates/ })).toBeVisible();
  await expect(dock).toHaveCount(0);
  await back(page, 'You');
  await expect(you).toBeVisible();
  await expect(dock).toHaveCount(0);
  const returned = await watchDockReturn(page);
  await you.getByRole('button', { name: 'Done' }).click();
  await returned();
  await expect(dock).toBeVisible();
  await expect(dock).toHaveCSS('animation-name', 'dock-return');
  await expect(dock).toHaveCSS('opacity', '1');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openYou(page);
  await you.getByRole('button', { name: 'Done' }).click();
  await expect(dock).toHaveCSS('animation-name', 'none');
});

test('You and New transaction block navigation from either edge only while open', async ({ page }) => {
  const edges = () => page.evaluate(() => [10, innerWidth / 2, innerWidth - 10].map(clientX => {
    const event = new Event('touchstart', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', { value: [{ clientX, clientY: 150 }] });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  }));
  const you = await openYou(page);
  expect(await edges()).toEqual([true, false, true]);
  await you.getByRole('button', { name: 'Done' }).click();
  await expect(you).toBeHidden();
  expect(await edges()).toEqual([false, false, false]);
  await page.locator('.dock [data-add]').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await edges()).toEqual([true, false, true]);
});

test('touch Back keeps a draft on the same screen', async ({ page }) => {
  test.skip(!await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'Touch navigation');
  await page.locator('#main a[href="#/accounts"]').first().click();
  await expect(page).toHaveURL(/#\/accounts$/);
  const url = page.url();
  const before = await page.evaluate(() => history.length);
  await page.locator('.dock [data-add]').click();
  const amount = page.getByRole('dialog').getByLabel('Amount', { exact: true });
  await amount.pressSequentially('1250');
  expect(await page.evaluate(() => history.length)).toBe(before);
  await page.evaluate(() => {
    const go = history.go.bind(history);
    history.go = delta => {
      if (delta === 1) performance.mark('restore-draft');
      go(delta);
    };
    history.back();
  });
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('restore-draft').length)).toBe(1);
  await expect(page).toHaveURL(url);
  await expect(amount).toHaveValue('12.50');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});
