import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/**
 * Real rendering with a big history: five years, about 10,000 transactions, restored through the app's
 * own Restore screen. Times, inside the page, each tab from the tap until its screen has drawn (two
 * animation frames after the title changes), opening the add sheet, and frame times while Activity
 * scrolls. Slides are off (reduced motion) so the app is timed, not the animation. The limits are far
 * above what a phone needs, because GitHub runs WebKit without a graphics card; the numbers are
 * attached to the report so a slowdown shows before it fails.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

test('screens draw quickly and Activity scrolls smoothly with five years of transactions', async ({ page }, info) => {
  const fixture = info.outputPath('large-ledger.json');
  execFileSync('npx', ['vitest', 'run', 'tests/stress/perf-fixture.test.ts'], { env: { ...process.env, PERF_FIXTURE: fixture }, stdio: 'ignore' });
  expect(existsSync(fixture)).toBe(true);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('link', { name: 'Restore a backup' }).click();
  await page.getByRole('link', { name: /^Restore from a backup/ }).click();
  await page.locator('#restore-file').setInputFiles(fixture);
  await expect(page.getByText('Valid backup')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: /Replace this device/ }).click();
  await page.getByLabel('Type REPLACE to confirm').fill('REPLACE');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByText('Backup restored')).toBeVisible({ timeout: 60_000 });
  await page.goto('/#/');
  await expect(page.locator('#main h1')).toHaveText('Home', { timeout: 30_000 });
  await page.waitForTimeout(1500);

  // From the tap to the new screen drawn: title changed, then two frames so layout and paint are done.
  const timeTap = async (click: () => Promise<void>, done: string, title?: string) => {
    await page.evaluate(([done, title]) => {
      const w = window as unknown as { tapTime?: Promise<number> };
      w.tapTime = new Promise<number>((resolve) => {
        document.addEventListener('click', () => {
          const t0 = performance.now();
          const check = () => {
            const el = document.querySelector(done);
            if (el && (!title || el.textContent === title)) requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - t0)));
            else requestAnimationFrame(check);
          };
          check();
        }, { capture: true, once: true });
      });
    }, [done, title] as const);
    await click();
    return Math.round(await page.evaluate(() => (window as unknown as { tapTime: Promise<number> }).tapTime));
  };
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  const times: Record<string, number> = {};
  for (let round = 0; round < 2; round++) {
    for (const [name, href] of [['Activity', 'transactions'], ['Analytics', 'analytics'], ['Budget', 'budget'], ['Home', '']] as const) {
      const ms = await timeTap(() => nav.locator(`a[href="#/${href}"]`).click(), '#main h1', name);
      await expect(page.locator('#main h1')).toHaveText(name);
      await page.waitForTimeout(500);
      // The second round is what you feel after the app has warmed up; keep the slower of the two.
      times[name] = Math.max(times[name] ?? 0, ms);
    }
  }
  times['Add sheet'] = await timeTap(() => page.locator('[data-add]:visible').first().click(), '[role=dialog]');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);

  // Scroll Activity for two seconds, one step per frame, and record how long each frame took.
  await nav.locator('a[href="#/transactions"]').click();
  await expect(page.locator('#main h1')).toHaveText('Activity');
  await page.waitForTimeout(800);
  const frames = await page.evaluate(() => new Promise<number[]>((resolve) => {
    const el = document.getElementById('main')!;
    const out: number[] = [];
    let last = performance.now();
    const start = last;
    const step = (now: number) => {
      out.push(now - last);
      last = now;
      el.scrollTop += 40;
      if (now - start < 2000) requestAnimationFrame(step);
      else resolve(out.slice(1));
    };
    requestAnimationFrame(step);
  }));
  const sorted = [...frames].sort((a, b) => a - b);
  const p95 = Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0);
  const long = frames.filter((f) => f > 50).length;
  const report = { ...times, 'scroll frames': frames.length, 'scroll p95 ms': p95, 'frames over 50 ms': long };
  await info.attach('render timings', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
  console.log(`[${info.project.name}] render timings`, report);

  for (const [name, ms] of Object.entries(times)) expect(ms, `${name} drew in ${ms} ms`).toBeLessThan(3_000);
  expect(long, `${long} of ${frames.length} scroll frames took over 50 ms`).toBeLessThan(frames.length * 0.25);
});
