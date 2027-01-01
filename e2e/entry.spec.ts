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
          document.documentElement.dataset.stableOpening = String(samples.every(Boolean));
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
  await expect(dialog).toHaveCSS('transform', 'none');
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
  await expect(dialog).toHaveCSS('border-top-left-radius', '0px');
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
  await expect(dialog).toHaveCSS('border-top-left-radius', '0px');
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
  const fill = page.locator('[data-keyboard-fill]');
  await expect(fill).toHaveCSS('background-color', await panel.evaluate(el=>getComputedStyle(el).backgroundColor));
  expect(await page.evaluate(()=>document.elementFromPoint(180,700)?.hasAttribute('data-keyboard-fill'))).toBe(true);
  expect(await panel.evaluate(el => el.querySelector('h2')!.getBoundingClientRect().bottom <=
    el.querySelector('.overflow-y-auto')!.getBoundingClientRect().top)).toBe(true);
  await tags.blur();
  await expect.poll(bottom).toBe(874);
  await page.evaluate(() => visualViewport!.dispatchEvent(new Event('scroll')));
  await expect.poll(bottom).toBe(874);
});

test('account and category edge swipes return to the same draft', async ({page}) => {
  await exploreSample(page);
  await openAdd(page);
  const sheet = page.getByRole('dialog');
  const amount = page.getByLabel('Amount', {exact:true});
  await amount.fill('12.50');
  const swipe = (dx:number,dy:number) => sheet.evaluate((el,[x,y])=>{
    for (const type of ['touchstart','touchmove','touchend']) {
      const point = {identifier:1, clientX:40+(type==='touchstart'?0:x), clientY:200+(type==='touchstart'?0:y)};
      const event = new Event(type,{bubbles:true,cancelable:true});
      Object.assign(event,{touches:type==='touchend'?[]:[point],changedTouches:[point]});
      el.dispatchEvent(event);
    }
  },[dx,dy] as const);
  await sheet.getByRole('button',{name:/^Paid from/}).click();
  await swipe(15,120);
  await swipe(-100,0);
  await expect(sheet).toHaveAccessibleName('Paid from');
  await swipe(120,4);
  await expect(amount).toHaveValue('12.50');
  await sheet.getByRole('button',{name:'All categories'}).click();
  await swipe(120,4);
  await expect(amount).toHaveValue('12.50');
  const pending = page.waitForEvent('filechooser');
  await sheet.getByLabel('Add attachment').click();
  await (await pending).setFiles([]);
  await expect(sheet).toHaveCount(1);
  await expect(amount).toHaveValue('12.50');
});

test('File attaches a receipt image to the open transaction', async ({page}) => {
  await exploreSample(page);
  await openAdd(page);
  const pending = page.waitForEvent('filechooser');
  await page.getByLabel('Add attachment').click();
  const chooser = await pending;
  await expect(page.getByRole('dialog')).toHaveCount(1);
  const png = await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]!);
  await chooser.setFiles({
    name:'receipt.png', mimeType:'image/png', buffer:Buffer.from(png,'base64'),
  });
  await expect(page.getByLabel('Add photos')).toBeVisible();
  await expect(page.getByAltText('Receipt preview')).toHaveAttribute('src', /^blob:/);
});

test('detailed camera photos stay uncompressed and invalid replacements keep the original', async ({page}) => {
  await exploreSample(page);
  await openAdd(page);
  const photo = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1200;
    const ctx = canvas.getContext('2d')!;
    const pixels = ctx.createImageData(1200,1200);
    let seed = 123;
    for (let i=0;i<pixels.data.length;i+=4) {
      seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
      pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = seed >>> 24;
      pixels.data[i+3] = 255;
    }
    ctx.putImageData(pixels,0,0);
    return canvas.toDataURL('image/jpeg',0.9).split(',')[1]!;
  });
  await page.getByLabel('Add attachment').setInputFiles({name:'camera.jpg',mimeType:'image/jpeg',buffer:Buffer.from(photo,'base64')});
  const preview = page.getByAltText('Receipt preview');
  await expect(preview).toBeAttached({timeout:10000});
  const saved = (await preview.getAttribute('src'))!;
  expect(saved).toMatch(/^blob:/);
  await page.getByText('Check photo', { exact: false }).click();
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(1200);
  await page.getByLabel('Replace photo 1').setInputFiles({name:'bad.jpg',mimeType:'image/jpeg',buffer:Buffer.from('broken')});
  await expect(page.getByText(/couldn’t open this image/i)).toBeVisible();
  await expect(preview).toHaveAttribute('src',saved);
});

test('editing fields stay above the keyboard and split toggles keep their position', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await openAdd(page);
  const sheet = page.locator('[data-entry=form]');
  await expect(sheet).toHaveCSS('transform','none');
  await sheet.getByRole('button',{name:/More options/}).click();
  await expect(page.getByRole("button",{name:/^Dismiss: /})).toHaveCount(0,{timeout:10000});
  const toggle = sheet.getByRole('switch',{name:/Split across categories/});
  await toggle.evaluate(el=>el.closest('label')!.scrollIntoView({block:'center'}));
  const position = () => toggle.evaluate(el=>el.closest('label')!.getBoundingClientRect().top);
  const before = await position();
  for (const checked of [true,false]) {
    await toggle.click();
    await expect(toggle).toBeChecked({checked});
    await expect.poll(async()=>Math.abs(await position()-before)).toBeLessThan(3);
  }
  const resize = (height:number) => page.evaluate(h=>{
    Object.defineProperty(visualViewport!, 'height',{configurable:true,value:h});
    visualViewport!.dispatchEvent(new Event('resize'));
  },height);
  for (const name of ['Notes (optional)','Merchant (optional)','Add tags']) {
    const input = sheet.getByLabel(name,{exact:true});
    await input.evaluate(el=>el.focus({preventScroll:true}));
    await resize(370);
    await expect.poll(()=>sheet.evaluate(el=>el.getBoundingClientRect().bottom)).toBeCloseTo(370,0);
    await expect.poll(()=>input.evaluate(el=>{
      const rect = el.getBoundingClientRect();
      const body = el.closest('form')!.parentElement!.getBoundingClientRect();
      return rect.top >= body.top + 4 && rect.bottom <= body.bottom - 8;
    })).toBe(true);
    await input.fill('Test');
  }
});

test('grouped fields highlight a single row without changing its geometry', async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await openAdd(page);
  const sheet = page.locator('[data-entry=form]');
  await expect(sheet).toHaveCSS('transform','none');
  await sheet.getByRole('button',{name:/More options/}).click();
  for (const name of ['Merchant (optional)','Notes (optional)','Add tags']) {
    const field = sheet.getByLabel(name,{exact:true});
    const row = field.locator('..');
    await field.blur();
    const background = await row.evaluate(el=>getComputedStyle(el).backgroundColor);
    const height = await row.evaluate(el=>el.getBoundingClientRect().height);
    await field.focus();
    await expect(field).toHaveCSS('outline-style','none');
    await expect(row).toHaveCSS('outline-style','none');
    await expect(row).toHaveCSS('background-color',background);
    const halo = () => row.evaluate(el=>getComputedStyle(el,'::after').boxShadow);
    expect(await halo()).toContain('0px 0px 0px 4px');
    await field.blur();
    expect(await halo()).toBe('none');
    expect(await row.evaluate(el=>el.getBoundingClientRect().height)).toBe(height);
  }
});

test('multiline notes stay inside the halo with More options above Save', async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await openAdd(page);
  const sheet = page.locator('[data-entry=form]');
  const notes = sheet.getByLabel('Notes (optional)');
  await expect(sheet).toHaveCSS('transform','none');
  await expect.poll(()=>sheet.evaluate(el=>el.getBoundingClientRect().top)).toBeCloseTo(0,0);
  await notes.focus();
  let previous = await notes.evaluate(el=>el.getBoundingClientRect().top);
  for (const height of [800,750,740,600,464]) {
    await page.evaluate(h=>{
      Object.defineProperty(visualViewport!, 'height',{configurable:true,value:h});
      visualViewport!.dispatchEvent(new Event('resize'));
    },height);
    await expect.poll(()=>sheet.evaluate(el=>el.getBoundingClientRect().bottom)).toBeCloseTo(height,0);
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const top = await notes.evaluate(el=>el.getBoundingClientRect().top);
    if (height === 800) expect(Math.abs(top-previous)).toBeLessThan(80);
    if (height === 740) expect(Math.abs(top-previous)).toBeLessThanOrEqual(11);
    previous = top;
  }
  await notes.fill('Lunch with Alex\nSplit the check\nPaid by card\nReceipt attached');
  await expect.poll(()=>sheet.evaluate(el=>el.getBoundingClientRect().bottom)).toBeCloseTo(464,0);
  await expect.poll(()=>sheet.evaluate(el=>el.getBoundingClientRect().top)).toBeCloseTo(0,0);
  await expect.poll(()=>notes.evaluate(el=>{
    const field = el as HTMLTextAreaElement;
    const editor = field.parentElement!.getBoundingClientRect();
    const rect = field.getBoundingClientRect();
    const body = field.closest('[data-sheet-body]')!.getBoundingClientRect();
    const more = field.closest('form')!.querySelector('.entry-more')!.getBoundingClientRect();
    return field.scrollHeight <= field.clientHeight + 1 && rect.top >= editor.top + 10 &&
      rect.bottom <= editor.bottom - 10 && editor.top >= body.top && more.bottom <= body.bottom + 1;
  })).toBe(true);
});

test('keypad expense keeps its amount and details until Save', async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await page.getByRole('button',{name:'Add a transaction'}).click({delay:400});
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
  const dialog=page.getByRole('dialog');
  const pad=dialog.getByRole('group',{name:'Keypad'});
  for (const digit of '5.257') await pad.getByRole('button',{name:digit,exact:true}).click();
  await expect(dialog.getByLabel('Amount',{exact:true})).toHaveText('$5.25');
  await dialog.getByLabel('Title',{exact:true}).fill('Iced latte');
  await dialog.getByLabel('Title',{exact:true}).press('Enter');
  await dialog.getByRole('button',{name:/^Category/}).click();
  await dialog.getByRole('searchbox').fill('Dining');
  await dialog.getByRole('button',{name:'Dining out',exact:true}).click();
  await dialog.getByRole('button',{name:/Paid from/}).click();
  await dialog.getByRole('button',{name:/Checking.*USD/}).first().click();
  await dialog.getByRole('button',{name:'Details'}).click();
  const merchant=page.getByLabel('Merchant (optional)');
  await merchant.fill('Cafe');
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await dialog.getByRole('button',{name:/^Category/}).click();
  await dialog.getByRole('button',{name:'Health',exact:true}).first().click();
  await dialog.getByRole('button',{name:'Details'}).click();
  await expect(merchant).toHaveValue('Cafe');
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await expect(dialog.getByLabel('Title',{exact:true})).toHaveValue('Iced latte');
  await expect(page.locator('[data-entry=form]')).toBeVisible();
  await dialog.getByRole('button',{name:/Save expense/}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Iced latte',{exact:true}).first()).toBeVisible();
});

test('blank title can advance with Enter without saving', async ({page})=>{
  await exploreSample(page);
  await page.getByRole('button',{name:'Add a transaction'}).click({delay:400});
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
  await page.getByRole('dialog').getByLabel('Title',{exact:true}).press('Enter');
  await expect(page.getByLabel('Title',{exact:true})).toHaveValue('');
});

test('ledger suggestions fill a draft and leave saving to the user', async ({page}) => {
  await exploreSample(page);
  await page.getByRole('button',{name:'Add a transaction'}).click({delay:400});
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
  await page.getByLabel('Title',{exact:true}).focus();
  const group = page.getByRole('group',{name:'From your ledger'});
  const choice = group.getByRole('button').first();
  const name = await choice.locator('strong').innerText();
  await page.getByLabel('Title',{exact:true}).fill(name.slice(0,3));
  await choice.click();
  await expect(page.getByLabel('Title',{exact:true})).toHaveValue(name);
});

test('small keypad handles transfers, lending and borrowing without losing the amount',async({page})=>{
  await page.setViewportSize({width:320,height:620});
  await exploreSample(page);
  await page.getByRole('button',{name:'Add a transaction'}).click({delay:400});
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Transfer'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('button',{name:'Save transfer'})).toBeInViewport();
  await page.keyboard.type('120.90');
  await dialog.getByRole('button',{name:'Delete',exact:true}).click();
  await expect(dialog.getByLabel('Amount',{exact:true})).toHaveText('$120.9');
  await dialog.getByRole('radio',{name:'Lent'}).click();
  await dialog.getByRole('button',{name:/Person/}).click();
  await page.getByLabel('Person',{exact:true}).fill('Sam');
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await dialog.getByRole('radio',{name:'Borrowed'}).click();
  await expect(dialog.getByRole('button',{name:/Person.*Sam/})).toBeVisible();
  await expect(dialog.getByLabel('Amount',{exact:true})).toHaveText('$120.9');
  expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
});

test('keypad retains its mode colors across themes and accent preferences',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await page.getByRole('button',{name:'Add a transaction'}).click({delay:400});
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
  const pad=page.locator('[data-entry=form]');
  for(const theme of ['light','dark']){
    await page.evaluate(t=>{
      document.documentElement.dataset.theme=t;
      document.documentElement.dataset.accent='teal';
    },theme);
    await expect(pad).toHaveCSS('background-color',theme==='dark'?'rgb(15, 13, 25)':'rgb(246, 245, 250)');
    for(const [mode,rgb] of [['Expense','124, 92, 240'],['Income','31, 157, 107'],['Transfer','47, 127, 224']] as const){
      await pad.getByRole('radio',{name:mode,exact:true}).click();
      await expect(pad.locator('.act button').last()).toHaveCSS('background-color','rgb('+rgb+')');
      await expect(pad.locator('.top')).toHaveCSS('background-image',new RegExp(rgb));
    }
  }
});
