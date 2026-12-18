import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

/**
 * A real update, end to end: install an "old" build, publish a "new" one in
 * its place, then Check for updates → Update now must reload into the new
 * version. (Runs its own server so the main suite's build is untouched.)
 */
const PORT = 4181;
test.use({ baseURL: `http://localhost:${PORT}/` });
const DIR = '.update-test';
const ROOT = new URL('..', import.meta.url).pathname;
// Run Vite directly (not through npx), so stopping the server really stops it.
const VITE = new URL('../node_modules/vite/bin/vite.js', import.meta.url).pathname;

function build(version: string) {
  execFileSync(process.execPath, [VITE, 'build', '--outDir', DIR, '--emptyOutDir', '--logLevel', 'error'], { cwd: ROOT, env: { ...process.env, PL_TEST_VERSION: version }, stdio: 'pipe' });
}
async function serve(): Promise<ChildProcess> {
  const p = spawn(process.execPath, [VITE, 'preview', '--outDir', DIR, '--port', String(PORT), '--strictPort', '--bypass-lock'], { cwd: ROOT, stdio: 'pipe' });
  let log = '';
  p.stdout?.on('data', (d) => { log += String(d); });
  p.stderr?.on('data', (d) => { log += String(d); });
  for (let i = 0; i < 150; i++) {
    try {
      if ((await fetch(`http://localhost:${PORT}/`)).ok) return p;
    } catch (e) { if (i === 149) log += `\nlast fetch error: ${String((e as Error & { cause?: unknown }).cause ?? e)}`; }
    await new Promise((r) => setTimeout(r, 200));
  }
  p.kill('SIGTERM');
  throw new Error(`preview server did not start:\n${log}`);
}
async function stop(p: ChildProcess | null) {
  if (!p || p.exitCode !== null) return;
  const exited = new Promise((r) => p.once('exit', r));
  p.kill('SIGTERM');
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5_000))]);
}

test.describe.configure({ mode: 'serial' });

test('Update now switches to the new version', async ({ page }) => {
  test.skip(test.info().project.name !== 'iphone', 'one run is enough');
  test.setTimeout(180_000);
  let server: ChildProcess | null = null;
  try {
    build('1.0.0-old');
    server = await serve();
    // A sample payment can be due on either launch. Acknowledge only the
    // reminder dialog, just as a person would before tapping Settings.
    const reminder = page.getByRole('dialog', { name: 'Payment reminder' });
    await page.addLocatorHandler(reminder, async () => {
      await reminder.getByRole('button', { name: 'Close', exact: true }).click();
    });
    await exploreSample(page);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload(); // like reopening the app: the page is now run by the installed version
    await page.goto(`http://localhost:${PORT}/#/settings?section=updates`);
    await expect(page.getByText('PocketLedger version 1.0.0-old')).toBeVisible();

    // Publish a newer version.
    await stop(server);
    build('2.0.0-new');
    server = await serve();

    // One button: Check for updates turns into Update now when a new version is found.
    await page.getByRole('button', { name: 'Check for updates' }).click({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Update now', exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Check for updates' })).toHaveCount(0);
    await expect(page.getByText('A new version is downloaded and ready.')).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'A new version of PocketLedger is ready.' })).toBeVisible();
    await page.getByRole('button', { name: 'Add a transaction' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('Update available', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Update available', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Update now', exact: true }).click();
    await expect(page.getByText('PocketLedger version 2.0.0-new')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('A new version of PocketLedger is ready.')).toHaveCount(0);
    await page.getByRole('button', { name: 'Check for updates' }).click({ timeout: 10_000 });
    await expect(page.getByText(/You’re up to date/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Check for updates' })).toBeVisible();
    // The data survived the update.
    await page.goto(`http://localhost:${PORT}/#/`);
    await expect(page.getByText('Sample data', { exact: false }).first()).toBeVisible();
  } finally {
    await stop(server);
    rmSync(new URL(`../${DIR}`, import.meta.url), { recursive: true, force: true });
  }
});
