import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/**
 * A real update, end to end: install an "old" build, publish a "new" one in
 * its place, then Check for updates → Update now must reload into the new
 * version. (Runs its own server so the main suite's build is untouched.)
 */
const PORT = 4181;
const DIR = '.update-test';
const ROOT = new URL('..', import.meta.url).pathname;

function build(version: string) {
  execFileSync('npx', ['vite', 'build', '--outDir', DIR, '--emptyOutDir', '--logLevel', 'error'], { cwd: ROOT, env: { ...process.env, PL_TEST_VERSION: version }, stdio: 'pipe' });
}
async function serve(): Promise<ChildProcess> {
  const p = spawn('npx', ['vite', 'preview', '--outDir', DIR, '--port', String(PORT), '--strictPort', '--bypass-lock'], { cwd: ROOT, stdio: 'pipe' });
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
function stop(p: ChildProcess | null) {
  p?.kill('SIGTERM');
}

test.describe.configure({ mode: 'serial' });

test('Update now switches to the new version', async ({ page }) => {
  test.skip(test.info().project.name !== 'iphone', 'one run is enough');
  test.setTimeout(180_000);
  let server: ChildProcess | null = null;
  try {
    build('1.0.0-old');
    server = await serve();
    await page.goto(`http://localhost:${PORT}/`);
    await page.getByRole('button', { name: 'Explore with sample data' }).click();
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload(); // like reopening the app: the page is now run by the installed version
    await page.goto(`http://localhost:${PORT}/#/settings`);
    await expect(page.getByText('PocketLedger version 1.0.0-old')).toBeVisible();

    // Publish a newer version.
    stop(server);
    build('2.0.0-new');
    server = await serve();

    await page.getByRole('button', { name: 'Check for updates' }).click();
    await expect(page.getByText('A new version is ready. Tap Update now.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('status').filter({ hasText: 'A new version of PocketLedger is ready.' })).toBeVisible();
    await page.getByRole('button', { name: 'Update now' }).click();
    await expect(page.getByText('PocketLedger version 2.0.0-new')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('A new version of PocketLedger is ready.')).toHaveCount(0);
    // The data survived the update.
    await page.goto(`http://localhost:${PORT}/#/`);
    await expect(page.getByText('Sample data', { exact: false }).first()).toBeVisible();
  } finally {
    stop(server);
    rmSync(new URL(`../${DIR}`, import.meta.url), { recursive: true, force: true });
  }
});
