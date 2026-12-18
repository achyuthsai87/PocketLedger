import { expect, test } from '@playwright/test';
import { exploreSample, openYou } from './helpers';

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
    await expect(page.locator('html')).toHaveAttribute('data-ios-standalone', '');
    const strip = () => page.screenshot({ clip: { x: 0, y: 0, width: 402, height: 62 } });
    const home = await strip();
    expect((await page.locator('#main').boundingBox())!.y).toBe(62);
    const you = await openYou(page);
    await expect(you).toHaveCSS('transform', 'none');
    expect((await you.boundingBox())!.y).toBe(0);
    expect((await you.getByRole('button', { name: 'Done' }).boundingBox())!.y).toBeGreaterThanOrEqual(62);
    expect((await strip()).equals(home)).toBe(true);
    await you.getByRole('link', { name: /^Accounts/ }).click();
    await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
    await expect(you).toBeHidden();
    expect((await strip()).equals(home)).toBe(true);
    await page.locator('.dock [data-add]').click();
    const entry = page.getByRole('dialog');
    await expect(entry).toHaveCSS('transform', 'none');
    expect((await strip()).equals(home)).toBe(true);
    await page.setViewportSize({ width: 402, height: 510 });
    await expect(entry).toHaveCSS('padding-top', '62px');
    expect((await strip()).equals(home)).toBe(true);
  });
}
