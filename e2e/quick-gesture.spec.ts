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
  await expect(income.locator("i")).toHaveCSS("background-color","rgb(33, 152, 90)");
  await expect(income.locator("i")).toHaveCSS("transform",/matrix\(1\.22,/);
  await page.mouse.up();
  await expect(page.getByRole('group',{name:'Keypad'})).toBeVisible();
  await expect(page.getByRole('button',{name:/Save income/i})).toBeVisible();
});

test('reduced motion and keyboard shortcuts preserve dismissal', async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.emulateMedia({reducedMotion:'reduce'});
  await exploreSample(page);
  const add=page.getByRole('button',{name:'Add a transaction'});
  await add.press('Shift+Enter');
  const menu=page.getByRole('dialog',{name:'Quick actions'});
  await expect(menu.locator('[data-shortcut]').first()).toHaveCSS('transform',/matrix\(1, 0, 0, 1, -122, -?52\)/);
  await menu.getByRole('button',{name:'Cancel'}).click();
  await expect(menu).toHaveCount(0);
  await add.click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Save expense'})).toBeVisible();
  await expect(page.getByRole('group',{name:'Keypad'})).toBeVisible();
});

test('touch drag to scan requests the camera once',async({page,browserName})=>{
  test.skip(browserName!=='chromium','Uses Chromium touch injection');
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await page.evaluate(()=>{
    let calls=0;
    Object.defineProperty(navigator,'vibrate',{value:(ms:number)=>{
      document.documentElement.dataset.pulses=(document.documentElement.dataset.pulses??'')+ms+',';
      return true;
    }});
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
  await expect(scan).toHaveCSS('transform',/122, -52/);
  const target=(await scan.boundingBox())!;
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:target.x+target.width/2,y:target.y+target.height/2}]});
  await expect(scan).toHaveAttribute('data-highlight','true');
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await expect(page.getByLabel('Choose photos')).toBeAttached();
  await expect(page.locator('html')).toHaveAttribute('data-calls','1');
  await expect(page.locator('html')).toHaveAttribute('data-pulses','10,8,16,');
});

test('the fan follows direction beyond the circles and returning to the center cancels',async({page})=>{
  await page.setViewportSize({width:320,height:700});
  await exploreSample(page);
  const add=page.getByRole('button',{name:'Add a transaction'});
  const box=(await add.boundingBox())!;
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  const menu=page.getByRole('dialog',{name:'Quick actions'});
  await expect(menu.getByText('Slide to choose')).toBeVisible();
  await expect(menu.getByRole('button',{name:'Scan receipt'})).toBeInViewport({ratio:1});
  await page.mouse.move(x+90,y-215);
  await expect(menu.getByRole('button',{name:'Transfer'})).toHaveAttribute('data-highlight','true');
  await expect(menu.getByText('Release to open')).toBeVisible();
  await page.mouse.move(x,y);
  await page.mouse.up();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('switch fallback leaves no controls behind and blocked feedback cannot prevent entry',async({page})=>{
  await exploreSample(page);
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'vibrate',{value:undefined,configurable:true});
    Object.defineProperty(navigator,'maxTouchPoints',{value:1});
    if(!('switch' in HTMLInputElement.prototype))
      Object.defineProperty(HTMLInputElement.prototype,'switch',{value:false});
    document.addEventListener('change',event=>{
      if(event.target instanceof HTMLInputElement && event.target.hasAttribute('switch'))
        document.documentElement.dataset.switched='yes';
    });
  });
  await page.getByRole('button',{name:'Add a transaction'}).click({delay:400});
  await expect(page.locator('html')).toHaveAttribute('data-switched','yes');
  await expect(page.locator('body > label input[switch]')).toHaveCount(0);
  await page.evaluate(()=>{Object.defineProperty(navigator,'vibrate',{value:()=>{throw new Error('blocked')}})});
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
  await expect(page.getByRole('group',{name:'Keypad'})).toBeVisible();
});
