import { test, expect } from '@playwright/test';
import { exploreSample, openAdd } from './helpers';

test.beforeEach(async ({page}) => {
  await page.setViewportSize({width:375,height:790});
  await exploreSample(page);
});

test('More, Planning and Activity expose finance tools on a phone', async ({page}) => {
  const nav = page.getByRole('navigation',{name:'Main'}).last();
  await page.getByRole('button',{name:'Profile and settings',exact:true}).click();
  const more = page.getByRole('dialog',{name:'More'});
  await expect(more.getByRole('link',{name:'Investments'})).toBeVisible();
  await more.getByRole('button',{name:'Done'}).click();
  await nav.getByRole('link',{name:'Planning'}).click();
  await page.getByRole('radio',{name:'Cash flow'}).click();
  await expect(page.getByText('Emergency fund')).toBeVisible();
  await page.getByRole('link',{name:'Debt payoff planner'}).click();
  await expect(page.getByRole('heading',{name:'Payoff planner'})).toBeVisible();
  await page.goto('/#/transactions');
  await page.getByRole('button',{name:'Calendar',exact:true}).click();
  const calendar = page.getByRole('dialog',{name:'Calendar'});
  await calendar.getByRole('button',{name:/-01, \d+ transactions/}).click();
  await expect(page.getByRole('button',{name:/Filters, 1 on/})).toBeVisible();
  await page.getByRole('button',{name:'Subscriptions',exact:true}).click();
  await page.getByRole('button',{name:'Add subscription'}).click();
  await expect(page.getByRole('switch',{name:/This is a subscription/})).toBeChecked();
});

test('holding Add opens shortcuts while a tap still creates an entry', async ({page}) => {
  const add = page.getByRole('button',{name:'Add a transaction'});
  await add.click({delay:650});
  const quick = page.getByRole('dialog',{name:'Quick actions'});
  await quick.getByRole('button',{name:'Receipt'}).click();
  await expect(page.getByLabel('Gallery')).toBeAttached();
  await page.getByRole('dialog',{name:'Add attachment'}).getByRole('button',{name:'Cancel'}).click();
  await page.getByRole('button',{name:'Cancel'}).click();
  await openAdd(page);
  await expect(page.getByRole('button',{name:/More options/})).toBeVisible();
});
