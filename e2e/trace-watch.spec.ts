import { expect, test, type Page } from '@playwright/test';
import { exploreSample } from './helpers';

// The diagnostic log's behaviour detectors: everyday use raises no flags, and each kind of fault a
// person would see (a blink, a flash, a lost scroll place, a dead or missed tap) is flagged.
const FLAGS = /JUMP|BLANK|FLASH|LOST-PLACE|DEAD-TAP|MISSED-TAP|COLOUR-FLASH|SCROLL-JANK|STUCK-SCROLL/;
const flags = (page: Page) => page.evaluate((re) => (JSON.parse(localStorage.getItem('pl-trace-log') ?? '[]') as string[])
  .filter((l) => new RegExp(re).test(l)), FLAGS.source);
const logged = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('pl-trace-log') ?? '[]') as string[]);
// A finger scroll the page can see in both Chromium and WebKit: touch events around scroll steps.
const fingerScroll = (page: Page, by: number, steps: number, blockMs = 0) => page.evaluate(({ by, steps, blockMs }) => new Promise<void>((done) => {
  const m = document.getElementById('main')!;
  const touch = (type: string) => {
    const e = new Event(type, { bubbles: true });
    const at = [{ clientX: 200, clientY: 400 }];
    Object.defineProperty(e, 'touches', { value: type === 'touchend' ? [] : at });
    Object.defineProperty(e, 'changedTouches', { value: at });
    m.dispatchEvent(e);
  };
  touch('touchstart');
  let n = 0;
  const step = () => {
    if (blockMs) { const t = performance.now(); while (performance.now() - t < blockMs) { /* busy */ } }
    touch('touchmove');
    m.scrollTop += by;
    if (++n < steps) requestAnimationFrame(step); else { touch('touchend'); done(); }
  };
  requestAnimationFrame(step);
}), { by, steps, blockMs });
// Put a scroll area somewhere as a finger would (touch events around it), so it isn't read as the app moving.
const scrollTo = (page: Page, selector: string, y: number | 'end') => page.evaluate(({ selector, y }) => {
  const el = document.querySelector(selector)!;
  for (const type of ['touchstart', 'touchmove']) el.dispatchEvent(new Event(type, { bubbles: true }));
  el.scrollTop = y === 'end' ? el.scrollHeight : y;
  el.dispatchEvent(new Event('touchend', { bubbles: true }));
}, { selector, y });
// The CI machine's WebKit drops frames everywhere, so stutter is judged only where it is injected.
const unexpected = async (page: Page) => (await flags(page)).filter((l) => !/SCROLL-JANK/.test(l));
const flagged = async (page: Page, re: RegExp) => expect.poll(async () => (await flags(page)).some((l) => re.test(l)), { timeout: 4000 }).toBe(true);

test('the diagnostic log flags what a person would see go wrong, and nothing else', async ({ browser }) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ viewport: { width: 402, height: 700 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('pl-trace', '1'));
  await exploreSample(page);
  const nav = page.getByRole('navigation', { name: 'Main' }).last();

  // Everyday use: tabs, a scrolled screen, You, a Settings page and Back, a sheet opened and closed.
  for (const tab of ['Activity', 'Analytics', 'Planning', 'Home']) {
    await nav.getByRole('link', { name: tab }).tap();
    await page.waitForTimeout(500);
  }
  await scrollTo(page, '#main', 300);
  await page.waitForTimeout(300);
  await nav.getByRole('link', { name: 'Activity' }).tap();
  await page.waitForTimeout(500);
  await nav.getByRole('link', { name: 'Home' }).tap();
  await page.waitForTimeout(500);
  // Tap the avatar where it is: a click that first scrolls it into view would move the page itself.
  await page.locator('#main [data-avatar]').first().dispatchEvent('click');
  const you = page.getByRole('dialog', { name: 'You' });
  await expect(you).toBeVisible();
  await page.waitForTimeout(600);
  await you.getByRole('link', { name: /^Money settings/ }).dispatchEvent('click');
  await page.waitForTimeout(700);
  await scrollTo(page, '#main', 'end');
  await page.waitForTimeout(300);
  await page.getByRole('link', { name: /^Cushion/ }).dispatchEvent('click');
  await page.waitForTimeout(700);
  await page.goBack();
  await page.waitForTimeout(800);
  await page.goBack();
  await page.waitForTimeout(800);
  await page.getByRole('dialog', { name: 'You' }).getByRole('button', { name: 'Done' }).tap();
  await page.waitForTimeout(600);
  await page.locator('.dock [data-add]').tap();
  await page.waitForTimeout(600);
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).tap();
  await page.waitForTimeout(800);
  // A scroll by hand gets one line: what moved, from where to where, and how smoothly.
  await nav.getByRole('link', { name: 'Home' }).tap();
  await page.waitForTimeout(500);
  await scrollTo(page, '#main', 0);
  await page.waitForTimeout(400);
  await fingerScroll(page, 30, 8);
  await expect.poll(async () => (await logged(page)).some((l) => /scroll\s+screen #\/ 0 → \d+ \(down \d+\) in \d+ms · finger · worst frame \d+ms/.test(l))).toBe(true);
  expect(await unexpected(page)).toEqual([]);

  // A scroll that stutters, and a swipe that moves nothing.
  await page.waitForTimeout(400);
  await fingerScroll(page, -20, 6, 70);
  await flagged(page, /SCROLL-JANK\s+screen #\/ stuttered/);
  await scrollTo(page, '#main', 200);
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const m = document.getElementById('main')!;
    const touch = (type: string, y: number) => {
      const e = new Event(type, { bubbles: true });
      Object.defineProperty(e, 'touches', { value: type === 'touchend' ? [] : [{ clientX: 200, clientY: y }] });
      Object.defineProperty(e, 'changedTouches', { value: [{ clientX: 200, clientY: y }] });
      m.dispatchEvent(e);
    };
    touch('touchstart', 500);
    setTimeout(() => touch('touchend', 300), 150);
  });
  await flagged(page, /STUCK-SCROLL\s+screen #\/ did not move for a 200px swipe up/);

  // A dialog that shows for a tenth of a second.
  await page.evaluate(() => {
    const d = document.createElement('div');
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-label', 'Ghost');
    document.body.append(d);
    setTimeout(() => d.remove(), 100);
  });
  await flagged(page, /FLASH\s+dialog "Ghost"/);

  // A button that does nothing, and a touch whose tap never arrives.
  await page.evaluate(() => {
    const b = document.createElement('button');
    b.id = 'dead';
    b.textContent = 'Nothing';
    b.style.cssText = 'position:fixed;top:200px;left:20px;z-index:99';
    document.body.append(b);
  });
  await page.waitForTimeout(300);
  await page.locator('#dead').click();
  await flagged(page, /DEAD-TAP\s+button "Nothing"/);
  await page.evaluate(() => {
    const b = document.getElementById('dead')!;
    b.addEventListener('click', (e) => e.stopImmediatePropagation(), { capture: true });
    const at = { bubbles: true, pointerType: 'touch', clientX: 30, clientY: 210 };
    b.dispatchEvent(new PointerEvent('pointerdown', at));
    b.dispatchEvent(new PointerEvent('pointerup', at));
  });
  await flagged(page, /MISSED-TAP\s+button "Nothing"/);
  await page.evaluate(() => document.getElementById('dead')!.remove());

  // A blink on Back (one frame elsewhere, then back), and a Back that loses the scroll place.
  await scrollTo(page, '#main', 0);
  await page.getByRole('link', { name: /^Available cash/ }).first().tap();
  await page.waitForTimeout(700);
  await page.evaluate(() => addEventListener('popstate', () => {
    const m = document.getElementById('main')!;
    requestAnimationFrame(() => { const y = m.scrollTop; m.scrollTop = y + 200; requestAnimationFrame(() => { m.scrollTop = y; }); });
  }, { once: true }));
  await page.goBack();
  await flagged(page, /JUMP\s+.*after route POP/);
  // Keep enough scroll range on the shorter Money settings page for the injected jump.
  await page.setViewportSize({ width: 375, height: 320 });
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.waitForTimeout(700);
  await scrollTo(page, '#main', 400);
  await page.waitForTimeout(300);
  await page.getByRole('link', { name: /^Cushion/ }).dispatchEvent('click');
  await page.waitForTimeout(700);
  await page.evaluate(() => addEventListener('popstate', () => {
    setTimeout(() => { document.getElementById('main')!.scrollTop = 0; }, 200);
  }, { once: true }));
  await page.goBack();
  await flagged(page, /LOST-PLACE\s+screen #\/settings came back at 0 instead of 400/);
  await ctx.close();
});

test('the diagnostic log turns off with its own switch, and on again', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/settings?section=updates');
  await page.getByText('Diagnostic log',{exact:true}).click();
  const sw = page.getByRole('switch', { name: 'Record a diagnostic log' });
  // Tap the visible row, as a person does: the tap is itself logged while recording.
  const row = page.locator('label').filter({ has: sw });
  for (const want of [true, false, true, false]) {
    await row.click();
    await expect(sw).toBeChecked({ checked: want });
    expect(await page.evaluate(() => localStorage.getItem('pl-trace'))).toBe(want ? '1' : null);
  }
});
