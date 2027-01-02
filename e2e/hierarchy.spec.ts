import { test, expect } from '@playwright/test';
import { exploreSample, openAdd } from './helpers';

test.beforeEach(async ({page}) => {
  await page.setViewportSize({width:375,height:790});
  await exploreSample(page);
});

test('You, Planning and Activity expose finance tools on a phone', async ({page}) => {
  const nav = page.getByRole('navigation',{name:'Main'}).last();
  await page.getByRole('button',{name:'Profile and settings',exact:true}).click();
  const more = page.getByRole('dialog',{name:'You'});
  await expect(more.getByRole('link',{name:'Investments'})).toBeVisible();
  await more.getByRole('button',{name:'Done'}).click();
  await nav.getByRole('link',{name:'Planning'}).click();
  await page.getByRole('radio',{name:'Cash flow'}).click();
  await expect(page.getByText('Emergency fund')).toBeVisible();
  await page.getByRole('link',{name:'Debt payoff planner'}).click();
  await expect(page.getByRole('heading',{name:'Payoff planner'})).toBeVisible();
  await page.goto('/#/transactions');
  await expect(page.getByRole('button',{name:'Subscriptions',exact:true})).toHaveCount(0);
  await expect(page.getByRole('link',{name:'Scheduled'})).toHaveCount(0);
  await expect(page.locator('.activity-summary, .donut-row')).toHaveCount(0);
  await expect(page.locator('.editable-row').first()).toBeInViewport();
  await page.getByRole('button',{name:'Filters'}).click();
  await page.getByRole('button',{name:'Calendar',exact:true}).click();
  const calendar = page.getByRole('group',{name:'Calendar'});
  await calendar.getByRole('button',{name:/-01, \d+ transactions/}).click();
  await page.getByRole('button',{name:/Show .*transaction/}).click();
  await expect(page.getByRole('button',{name:/Filters, 1 on/})).toBeVisible();
  await page.goto('/#/recurring');
  await page.getByRole('button',{name:'Add subscription'}).click();
  await expect(page.getByRole('switch',{name:/This is a subscription/})).toBeChecked();
});

test('holding Add opens shortcuts and a tap allows manual entry', async ({page}) => {
  const add = page.getByRole('button',{name:'Add a transaction'});
  await add.click({delay:650});
  const quick = page.getByRole('dialog',{name:'Quick actions'});
  await quick.getByRole('button',{name:'Scan receipt'}).click();
  await expect(page.getByLabel('Choose photos')).toBeAttached();
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await openAdd(page);
  await expect(page.getByRole('button',{name:/More options/})).toBeVisible();
});

test('Quick actions requests the rear camera on tap and releases it on close and capture', async ({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'Uses Chromium canvas stream for a simulated camera');
  await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const context = canvas.getContext('2d')!;
    const root = document.documentElement.dataset;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {value: (options: MediaStreamConstraints) => {
      root.camera = JSON.stringify(options.video);
      const stream = canvas.captureStream(10);
      const track = stream.getVideoTracks()[0]!;
      const timer = setInterval(() => context.fillRect(0,0,640,480), 100);
      const stop = track.stop.bind(track);
      root.stopped = 'no';
      track.stop = () => { clearInterval(timer); stop(); root.stopped = 'yes'; };
      return Promise.resolve(stream);
    }});
  });
  for (const action of ['Close', 'Capture receipt']) {
    await page.getByRole('button',{name:'Add a transaction'}).click({delay:650});
    await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Scan receipt'}).click();
    await expect(page.locator('html')).toHaveAttribute('data-camera', /environment/);
    await expect(page.getByRole('button',{name:'Capture receipt'})).toBeEnabled();
    await expect(page.getByRole('button',{name:'Flash'})).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('data-stopped','no');
    await page.getByRole('button',{name:action,exact:true}).click();
    await expect(page.locator('html')).toHaveAttribute('data-stopped','yes');
    if (action !== 'Close') {
      await expect(page.getByText('Reading receipt',{exact:true})).toBeVisible();
      await page.getByRole('button',{name:'Cancel',exact:true}).click();
    }
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
});

test('You groups destinations and opens profile, tags, updates and preferences directly', async ({page}) => {
  await page.locator('#main [data-avatar]').first().click();
  const you = page.getByRole('dialog', {name:'You'});
  await expect(you.locator('h2.h2')).toHaveText(['Money','Planning','Organization','Preferences','Data & safety','About']);
  for (const heading of await you.locator('h2.h2').all()) {
    await expect(heading).toHaveCSS('font-size', '13px');
    await expect(heading).toHaveCSS('font-weight', '600');
  }
  await expect(you.getByRole('link', {name:/Review/})).toHaveCount(0);
  await expect(you.getByRole('button',{name:'Quick actions'})).toHaveCount(0);
  const groups = [
    ['Accounts','Investments','Credit cards','Bills & recurring','People & IOUs'],
    ['Debt overview','Payoff planner'],
    ['Categories','Tags','Shortcuts, rules & rates'],
    ['Personalization','Money settings'],
    ['Backup & sync','Books check','Recently deleted'],
    ['Privacy & about','App updates'],
  ];
  for (const [i, labels] of groups.entries()) {
    await expect(you.locator('.card.py-1').nth(i).locator('a > span:nth-child(2)')).toHaveText(labels);
  }
  await expect(you.getByRole('link')).toHaveCount(18);
  for (const label of ['Accounts','Credit cards','Bills & recurring','Categories','Tags','Recently deleted']) {
    await expect(you.getByRole('link',{name:new RegExp('^'+label)}).locator('.muted')).toHaveText(/^\d+$/);
  }
  const back = async () => {
    await page.getByRole('button',{name:'Back to You', exact:true}).click();
    await expect(you).toBeVisible();
  };
  await you.getByRole('link',{name:/Edit profile/}).click();
  await expect(page.getByLabel('Your name')).toBeVisible();
  await back();
  await you.getByRole('link',{name:/^Tags/}).click();
  await expect(page.locator('#main h1')).toHaveText('Manage Tags');
  await back();
  await you.getByRole('link',{name:/^App updates/}).click();
  await expect(page.getByRole('button',{name:'Check for updates'})).toBeVisible();
  await back();
  await you.getByRole('link',{name:/^Personalization/}).click();
  await expect(page.getByRole('radiogroup',{name:'Theme'})).toBeVisible();
  await page.getByText('Device preferences',{exact:true}).click();
  await expect(page.getByRole('heading',{name:'Offline receipt scanner'})).toBeVisible();
  await back();
  await you.getByRole('link',{name:/^Money settings/}).click();
  await expect(page.getByRole('radiogroup',{name:'Theme'})).toHaveCount(0);
  await page.locator('#lead').selectOption('7');
  await back();
  await you.getByRole('link',{name:/^Money settings/}).click();
  await expect(page.locator('#lead')).toHaveValue('7');
});
