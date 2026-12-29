import {test,expect} from '@playwright/test';
import {exploreSample} from './helpers';

test('hold and slide opens the highlighted action on release',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  const add=page.getByRole('button',{name:'Add a transaction'});
  const box=(await add.boundingBox())!;
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down();
  const menu=page.getByRole('dialog',{name:'Quick actions'});
  await expect(menu.locator('[data-shortcut]')).toHaveText(['Expense','Income','Transfer','Scan receipt']);
  const income=menu.getByRole('button',{name:'Income'});
  await income.hover();
  await expect(income).toHaveAttribute('data-highlight','true');
  await page.mouse.up();
  await expect(page.getByRole('dialog',{name:'Enter Title'})).toBeVisible();
  await page.getByRole('button',{name:'Cancel'}).click();
  await expect(page.getByRole('button',{name:/Save income/i})).toBeVisible();
});

test('reduced motion and keyboard shortcuts preserve dismissal', async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await exploreSample(page);
  const add=page.getByRole('button',{name:'Add a transaction'});
  await add.press('Shift+Enter');
  const menu=page.getByRole('dialog',{name:'Quick actions'});
  await expect(menu.locator('.quick-list')).toHaveCSS('transform','none');
  await menu.getByRole('button',{name:'Cancel'}).click();
  await expect(menu).toHaveCount(0);
  await add.click();
  await expect(page.getByRole('dialog',{name:'Enter Title'})).toBeVisible();
});

test('touch drag to scan requests the camera once',async({page,browserName})=>{
  test.skip(browserName!=='chromium','Uses Chromium touch injection');
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await page.evaluate(()=>{
    let calls=0;
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{
      document.documentElement.dataset.calls=String(++calls);
      return Promise.resolve(null);
    }});
  });
  const box=(await page.getByRole('button',{name:'Add a transaction'}).boundingBox())!;
  const touch=await page.context().newCDPSession(page);
  const x=box.x+box.width/2;
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:box.y+box.height/2}]});
  const scan=page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Scan receipt'});
  await expect(scan).toBeVisible();
  await expect(scan).toHaveCSS('opacity','1');
  await expect(page.locator('.quick-list')).toHaveCSS('transform','none');
  const target=(await scan.boundingBox())!;
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:target.x+target.width/2,y:target.y+target.height/2}]});
  await expect(scan).toHaveAttribute('data-highlight','true');
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await expect(page.getByLabel('Choose photos')).toBeAttached();
  await expect(page.locator('html')).toHaveAttribute('data-calls','1');
});
