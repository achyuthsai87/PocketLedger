import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { loadAppsScriptFrom, type FakeScript } from '../tests/fakes/appsScriptCore';
import { closed, entry, expectHome, setUpLedger } from './helpers';

// A controlling WebKit worker can bypass route() after reload. Keep the
// in-memory Google endpoint isolated. Offline and update tests use real workers.
test.use({ serviceWorkers: 'block' });

/**
 * The real Backup & Sync screens against the real Apps Script code: calls
 * to script.google.com are answered by apps-script/Code.gs running here
 * on an in-memory spreadsheet and Drive folder.
 */
const CODE = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
const SECRET = 'K7Q2-9XMB-4TRW-HZ8C-1NPV-6DGS-3JFE-0YAK-5WMT-8RQB-2CXZ-7HNP-4VGD';
const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbx_E2E_deployment_123/exec';
/** As the app and the script read a secret: capitals, no spaces or dashes, O→0, I/L→1. */
const normalizeSecret = (x: string) => x.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

async function google(target: Page | BrowserContext, script: FakeScript) {
  await target.route('https://script.google.com/**', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST' && req.method() !== 'GET') return route.fulfill({ status: 405, body: '' });
    try {
      const res = await script.fetch(SCRIPT_URL, req.method() === 'GET' ? { method: 'GET' } : { method: 'POST', body: req.postData() ?? '' });
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await res.json()) });
    } catch {
      await route.abort('failed');
    }
  });
}

async function connect(page: Page) {
  await page.goto('/#/backup?section=google');
  await page.getByLabel('Web app URL').fill(SCRIPT_URL);
  await page.getByLabel('Secret', { exact: true }).fill(SECRET);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
}

const rows = (script: FakeScript, tab: string) => script.ss.tab(tab)?.records() ?? [];

test('connects a Google Sheet, syncs changes on its own, and backs up to Drive', async ({ page }) => {
  const script = loadAppsScriptFrom(CODE, null); // a fresh script: no PL_SECRET yet
  await google(page, script);
  await setUpLedger(page);

  await page.goto('/#/more');
  await expect(page.getByRole('link',{name:/Backup & sync.*Never backed up/})).toBeVisible();
  await page.getByRole('link', { name: /Edit profile/ }).click();
  await page.getByLabel('Your name').fill('Sai');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved. Hi, Sai!')).toBeVisible();
  await page.goto('/#/settings?section=updates');
  await expect(page.getByRole('button', { name: 'Check for updates' })).toBeVisible();

  // First time: the app generates the secret; you put it in Script properties as PL_SECRET.
  await page.goto('/#/backup?section=google');
  await page.getByLabel('Web app URL').fill(SCRIPT_URL);
  await page.getByRole('button', { name: /Generate a secret/ }).click();
  const secret = (await page.getByLabel('New secret', { exact: true }).textContent()) ?? '';
  expect(normalizeSecret(secret)).toMatch(/^[0-9A-Z]{52}$/);
  await expect(page.getByLabel('Secret', { exact: true })).toHaveValue(secret);
  // Not yet added to the script: the app says exactly that.
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Your script has no secret yet' })).toBeVisible();
  script.props.set('PL_SECRET', secret);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Connected. Your records are now in the sheet.')).toBeVisible();
  await expect(page.getByText('Synced', { exact: true }).first()).toBeVisible();
  // The secret is gone from the screen and from storage; requests were signed.
  await expect(page.getByLabel('Secret', { exact: true })).toHaveCount(0);
  expect(await page.content()).not.toContain(secret);
  // Everything this device stores (every table, read straight from IndexedDB) holds no trace of it.
  const stored = await page.evaluate(() => new Promise<string>((resolve, reject) => {
    const req = indexedDB.open('pocketledger');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const idb = req.result;
      const names = [...idb.objectStoreNames];
      const tx = idb.transaction(names, 'readonly');
      const out: Record<string, unknown> = {};
      for (const n of names) {
        const all = tx.objectStore(n).getAll();
        all.onsuccess = () => { out[n] = all.result; };
      }
      tx.oncomplete = () => { idb.close(); resolve(JSON.stringify(out)); };
    };
  }));
  expect(stored).toContain('google:connection');
  expect(stored).not.toContain(normalizeSecret(secret));
  expect(stored).not.toContain(secret.slice(0, 14));
  expect(JSON.stringify(script.calls)).not.toContain(normalizeSecret(secret));
  // 3 opening balances + 5 transactions, readable, with nothing a spreadsheet would run.
  expect(rows(script, 'Transactions')).toHaveLength(8);
  expect(rows(script, 'Settings')[0]).toMatchObject({ 'Your name': 'Sai' });
  expect(rows(script, 'Transactions').find((r) => r.Type === 'Transfer' && r.Accounts === 'Checking → Visa')).toMatchObject({ Amount: 200 });
  expect(script.ss.getSheets().flatMap((s) => s.formulas)).toEqual([]);

  // A new expense reaches the sheet by itself about 12 seconds later.
  await page.goto('/#/');
  await entry(page, { mode: 'Expense', amount: '12.30', account: 'Checking', category: 'Dining out', submit: 'Save expense' });
  await expect.poll(() => rows(script, 'Transactions').length, { timeout: 40_000 }).toBe(9);
  expect(rows(script, 'Transactions').find((r) => r.Amount === 12.3)).toMatchObject({ Categories: 'Dining out', Accounts: 'Checking' });

  // Check the sheet, pause and resume.
  await page.goto('/#/backup?section=google');
  await expect(page.getByText('Google account', { exact: true })).toBeVisible();
  await expect(page.getByText('me@example.com')).toBeVisible();
  await page.getByRole('button', { name: 'Check the sheet' }).click();
  await expect(page.getByRole('status').getByText('The sheet matches this device')).toBeVisible();
  expect(rows(script, 'Sync Metadata').length).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Pause sync' }).click();
  await expect(page.getByText('Paused', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sync now' })).toBeDisabled();
  await page.getByRole('button', { name: 'Resume sync' }).click();
  await expect(page.getByText('Synced', { exact: true }).first()).toBeVisible();
  await page.goto('/#/backup?section=history');
  await expect(page.getByRole('heading', { name: 'Sync history' })).toBeVisible();

  // Daily encrypted backups.
  await page.goto('/#/backup?section=google');
  await page.getByLabel('Backup password (at least 10 characters)').fill('a long backup password');
  await page.getByLabel('Repeat backup password').fill('a long backup password');
  await page.getByLabel(/I’ve saved this password/).check();
  // Dismiss only expected status notices before tapping beneath the animated stack.
  async function clearNotices(name: RegExp) {
    const notices = page.getByRole('button', { name });
    await notices.evaluateAll(buttons => buttons.forEach(button => (button as HTMLButtonElement).click()));
    await expect(notices).toHaveCount(0);
  }
  await clearNotices(/^Dismiss: (The sheet matches|Sync paused|Sync resumed)/);
  const turnOn = page.getByRole('button', { name: 'Turn on daily backups' });
  await turnOn.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await turnOn.click();
  await expect(page.getByText('Backup completed').first()).toBeVisible({ timeout: 30_000 });
  const files = script.drive.live(/^PocketLedger_/).map((f) => f.name);
  expect(files.filter((n) => /^PocketLedger_\d{4}-\d{2}-\d{2}\.json$/.test(n))).toHaveLength(1);
  expect(files).toContain('PocketLedger_latest.json');
  expect(script.drive.live(/^PocketLedger_latest/)[0]!.content).not.toContain('Checking');
  await clearNotices(/^Dismiss: (Daily backups are on|Backup saved to Google Drive)/);
  await page.getByRole('button', { name: 'Show backups' }).click();
  await expect(page.getByRole('button', { name: 'Restore' })).toHaveCount(1);
});

test('a second device loads the sheet; a record changed on both asks which to keep', async ({ browser }) => {
  const script = loadAppsScriptFrom(CODE, SECRET);
  const ctxA = await browser.newContext(), ctxB = await browser.newContext();
  await google(ctxA, script);
  await google(ctxB, script);
  const a = await ctxA.newPage(), b = await ctxB.newPage();

  await setUpLedger(a);
  await connect(a);
  await expect(a.getByText('Connected. Your records are now in the sheet.')).toBeVisible();

  // A brand-new device takes everything from the sheet, with identical totals.
  await b.goto('/');
  await b.getByRole('link', { name: /connect your Google Sheet/ }).click();
  await b.getByRole('link', { name: /^Google Sheets & Drive/ }).click();
  await b.getByLabel('Web app URL').fill(SCRIPT_URL);
  await b.getByLabel('Secret', { exact: true }).fill(SECRET);
  await b.getByLabel('Name for this device').fill('Laptop');
  await b.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(b.getByText('Connected. Review the sheet’s data below before downloading it.')).toBeVisible();
  await b.getByRole('button', { name: 'Review the sheet’s data', exact: true }).click();
  await expect(b.getByText(/including 1 credit card/)).toBeVisible();
  await b.getByRole('button', { name: 'Download to this device' }).click();
  await b.getByRole('alertdialog').getByRole('button', { name: 'Download', exact: true }).click();
  await expect(b.getByRole('status').getByText('This device now matches the sheet')).toBeVisible();
  const totals = { cash: '$3,214.60', owed: '$50.00', worth: '$3,164.60', income: '$2,000.00', spending: '$135.40', kept: '$1,864.60', perHundred: '$93' };
  await expectHome(b, totals);

  // Both devices change the same purchase before syncing.
  for (const [p, amount] of [[a, '60'], [b, '70']] as const) {
    await p.goto('/#/transactions');
    await p.getByRole('button', { name: /Groceries.*Visa.*50\.00/ }).click();
    await p.getByRole('button', { name: 'Edit', exact: true }).click();
    await p.getByLabel('Amount', { exact: true }).fill(amount);
    await p.getByRole('button', { name: 'Save changes' }).click();
    await closed(p);
  }
  for (const p of [a, b]) {
    await p.goto('/#/backup');
    await p.getByRole('button', { name: 'Sync now' }).click();
  }
  await expect(b.getByRole('heading', { name: 'Choose between versions (1)' })).toBeVisible();
  await expect(b.getByText(/70\.00 USD/)).toBeVisible();
  await expect(b.getByText(/60\.00 USD/)).toBeVisible();
  await b.getByRole('button', { name: 'Keep this device’s' }).click();
  await expect(b.getByRole('status').getByText('Kept this device’s version')).toBeVisible();
  // The version not chosen is kept as a recovery copy.
  await b.goto('/#/backup?section=restore');
  await expect(b.getByRole('heading', { name: 'Recovery copies' })).toBeVisible();
  await expect(b.getByText(/Other version: .*60\.00 USD/)).toBeVisible();
  await expect(b.getByRole('button', { name: 'Bring it back' })).toBeVisible();
  await a.getByRole('button', { name: 'Sync now' }).click();
  await expect(a.getByText('Synced', { exact: true }).first()).toBeVisible();
  const same = { ...totals, cash: '$3,214.60', owed: '$70.00', worth: '$3,144.60', spending: '$155.40', kept: '$1,844.60', perHundred: '$92' };
  await expectHome(a, same);
  await expectHome(b, same);
  await ctxA.close();
  await ctxB.close();
});

test('says exactly what is wrong: a different secret, or another script’s URL', async ({ page }) => {
  const script = loadAppsScriptFrom(CODE, SECRET);
  await google(page, script);
  // Work Clock's script answers {"ok":true} and "Wrong secret", like any other script of yours.
  const WORK_CLOCK = 'https://script.google.com/macros/s/AKfycbx_WORKCLOCK_123/exec';
  await page.route(WORK_CLOCK, (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: route.request().method() === 'GET' ? '{"ok":true}' : '{"ok":false,"error":"Wrong secret"}' }));
  await page.goto('/#/backup?section=google');

  await page.getByLabel('Web app URL').fill(SCRIPT_URL);
  await page.getByLabel('Secret', { exact: true }).fill(SECRET.replace('K7Q2', 'K7Q3')); // one character off
  await page.getByRole('button', { name: 'Show secret' }).click();
  await expect(page.getByLabel('Secret', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Your script didn’t accept this secret' })).toBeVisible();
  await expect(page.getByRole('alert').getByText(/PL_SECRET must hold the same secret/)).toBeVisible();

  await page.getByLabel('Web app URL').fill(WORK_CLOCK);
  await page.getByLabel('Secret', { exact: true }).fill(SECRET);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'different Apps Script' })).toBeVisible();

  // Spaces, missing dashes and lower case don't matter.
  await page.getByLabel('Web app URL').fill(SCRIPT_URL);
  await page.getByLabel('Secret', { exact: true }).fill(`  ${SECRET.toLowerCase().replace(/-/g, ' ')} `);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected\./)).toBeVisible();
});

test('changing the secret on one device: the other asks for the new one and carries on', async ({ browser }) => {
  const script = loadAppsScriptFrom(CODE, SECRET);
  const ctxA = await browser.newContext(), ctxB = await browser.newContext();
  await google(ctxA, script);
  await google(ctxB, script);
  const a = await ctxA.newPage(), b = await ctxB.newPage();
  await setUpLedger(a);
  await connect(a);
  await expect(a.getByText('Connected. Your records are now in the sheet.')).toBeVisible();
  await connect(b);
  await b.getByRole('button', { name: 'Review the sheet’s data', exact: true }).click();
  await b.getByRole('button', { name: 'Download to this device' }).click();
  await b.getByRole('alertdialog').getByRole('button', { name: 'Download', exact: true }).click();
  await expect(b.getByRole('status').getByText('This device now matches the sheet')).toBeVisible();

  // The iPhone changes the secret (say the Mac was lost).
  await a.getByRole('button', { name: 'Change secret' }).click();
  const next = (await a.getByLabel('New secret', { exact: true }).textContent()) ?? '';
  await expect(a.getByRole('button', { name: 'Change secret', exact: true }).last()).toBeDisabled();
  await a.getByLabel(/I saved the new secret/).check();
  await a.getByRole('button', { name: 'Change secret', exact: true }).last().click();
  await expect(a.getByRole('status').getByText('Secret changed. Enter the new one on your other devices.')).toBeVisible();
  expect(script.props.get('PL_SECRET')).toBe(normalizeSecret(next));
  expect(JSON.stringify(script.calls)).not.toContain(normalizeSecret(next));

  // The Mac is refused, keeps its data, and asks for the new secret.
  await b.getByRole('button', { name: 'Sync now' }).click();
  await expect(b.getByText('Needs your secret').first()).toBeVisible();
  await expect(b.getByRole('heading', { name: 'Enter your secret on this device' })).toBeVisible();
  await b.getByLabel('Secret', { exact: true }).fill(SECRET);
  await b.getByRole('button', { name: 'Continue syncing' }).click();
  await expect(b.getByRole('alert').filter({ hasText: 'Your script didn’t accept this secret' })).toBeVisible();
  await b.getByLabel('Secret', { exact: true }).fill(next);
  await b.getByRole('button', { name: 'Continue syncing' }).click();
  await expect(b.getByRole('status').getByText('Secret accepted. Sync continues.')).toBeVisible();
  await expect(b.getByText('Synced', { exact: true }).first()).toBeVisible();
  await ctxA.close();
  await ctxB.close();
});

test('after updating from the version that sent the secret, a one-time card walks you through the script update', async ({ page }) => {
  const script = loadAppsScriptFrom(CODE, SECRET);
  let oldScript = false;
  await page.route('https://script.google.com/**', async (route) => {
    const req = route.request();
    if (oldScript) {
      // What the previous Code.gs (with a SECRET line) answers to the new app.
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: req.method() === 'GET' ? '{"ok":true,"app":"PocketLedger","version":2}' : '{"ok":false,"error":"Wrong secret"}' });
    }
    const res = await script.fetch(SCRIPT_URL, req.method() === 'GET' ? { method: 'GET' } : { method: 'POST', body: req.postData() ?? '' });
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await res.json()) });
  });
  await setUpLedger(page);
  await connect(page);
  await expect(page.getByRole('status').getByText('Connected. Your records are now in the sheet.')).toBeVisible();

  // Turn this into what the previous version left behind: the secret as text, no signing key, old script.
  oldScript = true;
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('pocketledger');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const idb = req.result;
      const tx = idb.transaction('meta', 'readwrite');
      const store = tx.objectStore('meta');
      const get = store.get('google:connection');
      get.onsuccess = () => {
        const { key: _key, ...rest } = get.result.value;
        store.put({ key: 'google:connection', value: { ...rest, secret: 'the-old-secret-from-code-gs', autoSync: true } });
      };
      tx.oncomplete = () => { idb.close(); resolve(); };
    };
  }));
  await page.reload();
  await page.goto('/#/backup');
  await expect(page.getByRole('heading', { name: 'One-time update: signed requests' })).toBeVisible();
  await expect(page.getByText('Needs your secret').first()).toBeVisible();
  const oneTime = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'One-time update: signed requests' }) });
  await expect(oneTime.getByRole('button', { name: 'Copy Code.gs' })).toBeVisible();

  await page.getByRole('button', { name: 'Generate a secret', exact: true }).click();
  const next = (await page.getByLabel('New secret', { exact: true }).textContent()) ?? '';
  // Not updated in Apps Script yet: the app says the script is old, not that the secret is wrong.
  await page.getByRole('button', { name: 'Continue syncing' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Your sheet runs an older script' })).toBeVisible();

  // You paste the new Code.gs, add PL_SECRET and deploy a new version.
  script.props.set('PL_SECRET', next);
  oldScript = false;
  await page.getByRole('button', { name: 'Continue syncing' }).click();
  await expect(page.getByRole('status').getByText('Secret accepted. Sync continues.')).toBeVisible();
  await expect(page.getByText('Synced', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'One-time update: signed requests' })).toHaveCount(0);
  const stored = await page.evaluate(() => new Promise<string>((resolve) => {
    const req = indexedDB.open('pocketledger');
    req.onsuccess = () => {
      const g = req.result.transaction('meta').objectStore('meta').get('google:connection');
      g.onsuccess = () => { resolve(JSON.stringify({ ...g.result.value, key: g.result.value.key ? 'CryptoKey' : null })); req.result.close(); };
    };
  }));
  expect(stored).not.toContain('the-old-secret');
  expect(stored).not.toContain('legacy');
  expect(stored).toContain('"key":"CryptoKey"');
});

test('hiding with a queued change sends it before the normal debounce', async ({ page }) => {
  const script = loadAppsScriptFrom(CODE, SECRET);
  await google(page, script);
  await setUpLedger(page);
  await connect(page);
  await expect(page.getByRole('status').getByText('Connected. Your records are now in the sheet.')).toBeVisible();
  // About 2 s after connecting the app runs one catch-up sync. A change saved while that run is
  // still going gets its own run straight after, which on a slow runner beats the debounce under test.
  const base = script.calls.length;
  await expect.poll(() => script.calls.length, { timeout: 8000 }).toBeGreaterThan(base);
  let seen = -1;
  await expect.poll(async () => {
    const settled = script.calls.length === seen;
    seen = script.calls.length;
    if (!settled) await page.waitForTimeout(750);
    return settled;
  }, { timeout: 10000 }).toBe(true);
  await page.goto('/#/');
  await entry(page, { mode: 'Expense', amount: '12.30', account: 'Checking', category: 'Dining out', submit: 'Save expense' });
  expect(rows(script, 'Transactions')).toHaveLength(8);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => rows(script, 'Transactions').length, { timeout: 8000 }).toBe(9);
});

test('Home warns when a sync fails, and Try again clears it once the sheet answers', async ({ page }) => {
  const script = loadAppsScriptFrom(CODE, SECRET);
  await google(page, script);
  let down = false;
  // Registered last, so it runs first: while "down", Google answers with a server error.
  await page.route('https://script.google.com/**', (route) => (down ? route.fulfill({ status: 500, body: 'Internal error' }) : route.fallback()));
  await setUpLedger(page);
  await connect(page);
  await expect(page.getByRole('status').getByText('Connected. Your records are now in the sheet.')).toBeVisible();

  down = true;
  await page.goto('/#/');
  await entry(page, { mode: 'Expense', amount: '12.30', account: 'Checking', category: 'Dining out', submit: 'Save expense' });
  const banner = page.getByRole('status').filter({ hasText: 'Google Sheet copy isn’t up to date' });
  await expect(banner).toBeVisible({ timeout: 40_000 });
  await expect(banner).toContainText('The last sync didn’t finish.');
  await expect(banner).toContainText('Everything you record is still saved on this device');

  down = false;
  await banner.getByRole('button', { name: 'Try again' }).click();
  await expect(banner).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => rows(script, 'Transactions').some((r) => r.Amount === 12.3), { timeout: 20_000 }).toBe(true);
  await expect(banner).toBeHidden();
});
