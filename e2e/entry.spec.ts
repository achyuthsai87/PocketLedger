import { test, expect } from '@playwright/test';
import { exploreSample, openAdd } from './helpers';

test('entry keeps the draft through category, account and date selection on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 790 });
  await exploreSample(page);
  await openAdd(page);
  const dialog = page.getByRole('dialog');
  const button = (name: RegExp) => dialog.getByRole('button', { name });
  await dialog.getByLabel('Amount', { exact: true }).pressSequentially('2480');
  await button(/^All categories$/).click();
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
