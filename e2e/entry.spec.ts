import { test, expect } from '@playwright/test';
import { exploreSample, openAdd } from './helpers';

test('entry keeps the draft through category, account and date selection on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 790 });
  await exploreSample(page);
  // Sample the opening frames before the keyboard changes the visible height.
  await page.evaluate(() => {
    const samples: boolean[] = [];
    const sample = () => {
      const sheet = document.querySelector('[data-entry="form"]');
      if (sheet) {
        const host = sheet.closest<HTMLElement>('[data-overlay]')!;
        const layer = host.querySelector('[data-entry-backdrop]')!;
        const bounds = layer.getBoundingClientRect();
        const scrim = getComputedStyle(layer);
        const transparent = 'rgba(0, 0, 0, 0)';
        samples.push(bounds.top === 0 && bounds.bottom >= document.documentElement.clientHeight &&
          getComputedStyle(host).backgroundColor === transparent &&
          scrim.opacity === '1' && scrim.backgroundColor.startsWith('rgba(') &&
          scrim.backgroundColor !== transparent);
        if (samples.length === 5) {
          host.dataset.stableOpening = String(samples.every(Boolean));
          return;
        }
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await openAdd(page);
  await expect(page.locator('[data-stable-opening]')).toHaveAttribute('data-stable-opening', 'true');
  const backdrop = page.locator('[data-entry-backdrop]');
  await expect(backdrop).toHaveCSS('backdrop-filter', 'blur(9px)');
  const dialog = page.getByRole('dialog');
  const button = (name: RegExp) => dialog.getByRole('button', { name });
  const merchantTop = () => dialog.getByLabel('Merchant (optional)').evaluate(el =>
    el.getBoundingClientRect().top - el.closest('form')!.getBoundingClientRect().top);
  const beforeTyping = await merchantTop();
  await dialog.getByLabel('Amount', { exact: true }).pressSequentially('2480');
  expect(await merchantTop()).toBeCloseTo(beforeTyping, 0);
  await button(/^All categories$/).click();
  await expect(backdrop).toHaveCSS('backdrop-filter', 'blur(9px)');
  await dialog.getByRole('searchbox').fill('health');
  await button(/^Health$/).click();
  await button(/^Paid from/).click();
  await button(/Checking.*USD/).first().click();
  await button(/^Date/).click();
  await button(/^Yesterday/).click();
  await expect(button(/^Health$/)).toHaveAttribute('aria-pressed', 'true');
  await expect(button(/^Paid from.*Checking/)).toBeVisible();
  await expect(button(/^Date.*Yesterday/)).toBeVisible();
  await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('24.80');
  await expect(dialog).toHaveCSS('border-top-left-radius', '24px');
  await page.setViewportSize({ width: 375, height: 490 });
  await expect(dialog).toHaveCSS('border-top-left-radius', '0px');
  await expect(dialog).toHaveCSS('border-top-right-radius', '0px');
  await expect(dialog).toHaveCSS('box-shadow', 'none');
  await expect(dialog).toHaveCSS('background-color', await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor));
  await expect.poll(() => dialog.evaluate(el => [0, innerWidth - 1].every(x =>
    el.contains(document.elementFromPoint(x, 0))))).toBe(true);
  await expect(button(/^Save expense.*24\.80/)).toBeInViewport();
  await expect.poll(() => dialog.locator('form').evaluate(form => {
    const body = form.parentElement!;
    return Math.max(body.scrollWidth - body.clientWidth, body.scrollHeight - body.clientHeight);
  })).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 375, height: 790 });
  await expect(dialog).toHaveCSS('border-top-left-radius', '24px');
  await expect(dialog.getByLabel('Amount', { exact: true })).toHaveValue('24.80');
});

test('installed app releases stale keyboard height after leaving tags', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  await exploreSample(page);
  await openAdd(page);
  const panel = page.locator('[data-entry=form]');
  await expect(panel).toHaveCSS('transform', 'none');
  await panel.getByRole('button',{name:/More options/}).click();
  const tags = panel.getByRole('textbox', { name: 'Add tags' });
  await tags.focus();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport!, 'height', { configurable: true, value: 480 });
    visualViewport!.dispatchEvent(new Event('resize'));
  });
  const bottom = () => panel.evaluate(el => Math.round(el.getBoundingClientRect().bottom));
  await expect.poll(bottom).toBe(480);
  expect(await panel.evaluate(el => el.querySelector('h2')!.getBoundingClientRect().bottom <=
    el.querySelector('.overflow-y-auto')!.getBoundingClientRect().top)).toBe(true);
  await tags.blur();
  await expect.poll(bottom).toBe(874);
  await page.evaluate(() => visualViewport!.dispatchEvent(new Event('scroll')));
  await expect.poll(bottom).toBe(874);
});
