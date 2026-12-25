import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {start} from '../server/main.mjs';
import {parseR2} from '../src/r2.js';

// A real, valid Wasm module and a representative r2 transcript. The VM test
// also exercises the actual r2 process; this test isolates UI navigation.
const bytes=Buffer.from([0,97,115,109,1,0,0,0,1,5,1,0x60,0,1,0x7f,3,2,1,0,10,6,1,4,0,0x41,42,0x0b]);
const transcript=['','0x18\n0x18 1 3 main','[]','[]','0x18\n 0x18 412a i32.const 42\n 0x1a 0b end','0x18 | return 42;',
  '__CFIDE_OPS__',JSON.stringify({addr:24,ops:[{offset:24,size:2,bytes:'412a'},{offset:26,size:1,bytes:'0b'}]})].join('\n__CFIDE_SECTION__\n').replace('\n__CFIDE_SECTION__\n__CFIDE_OPS__','\n__CFIDE_OPS__');
const response={...parseR2(transcript),binary:bytes.toString('base64'),name:'module.wasm',mode:'Test fixture'};
const server=await start({cf:process.execPath});
const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
try{
  for(const mobile of [false,true]){
    const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:800},hasTouch:mobile,isMobile:mobile,permissions:['clipboard-read','clipboard-write']});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>localStorage.setItem('cfide.auto-build','false'));
    await page.route('**/api/build',r=>r.fulfill({json:response}));
    await page.goto(url);
    await page.waitForFunction(()=>document.querySelector('#backend').textContent.includes('Local compiler'));
    assert.ok(await page.locator('#build').isHidden());
    await page.waitForFunction(()=>document.querySelector('#metrics').textContent.includes('Test fixture'));
    if(mobile)await page.click('#panels [data-view=inspect]');
    await page.locator('[data-pane=asm]').click();
    await page.locator('#analysis button.offset').first().click();
    await page.getByRole('button',{name:'Show bytes',exact:true}).click();
    const cell=(n,index=0)=>page.locator('.hex-cell[data-offset="'+n+'"]').nth(index);
    assert.equal(await page.locator('.hex-selected').count(),4);
    assert.match(await page.locator('.hex-status').innerText(),/0x18–0x19/);
    assert.match(await cell(0).getAttribute('class'),/hex-header/);
    assert.match(await cell(24).getAttribute('class'),/hex-code/);
    assert.match(await cell(23).getAttribute('class'),/hex-data/);
    if(mobile){
      assert.equal(await page.locator('.hex-row').first().locator('.hex-cell').count(),16);
      await cell(24,1).tap();await page.getByRole('button',{name:'Extend',exact:true}).tap();await cell(26).tap();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }else{
      await cell(24).scrollIntoViewIfNeeded();
      await cell(26).scrollIntoViewIfNeeded();
      const a=await cell(24).boundingBox();
      await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();
      // The selected-byte status can reflow the toolbar after pointerdown.
      const b=await cell(26).boundingBox();
      await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:5});await page.mouse.up();
    }
    assert.equal(await page.locator('.hex-selected').count(),6,`mobile=${mobile}: ${await page.locator('.hex-status').innerText()}`);
    assert.match(await page.locator('.hex-status').innerText(),/2 mapped instruction/);
    await page.getByRole('button',{name:'Copy hex',exact:true}).click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'41 2a 0b');
    await page.getByRole('button',{name:'Copy offset',exact:true}).click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'0x18');
    await page.getByRole('button',{name:'Show ASM',exact:true}).click();
    assert.equal(await page.locator('#analysis .instruction.current').count(),2);
    assert.equal(await page.inputValue('#function'),'0x18');
    await page.locator('[data-pane=bytes]').click();
    await cell(0).click();
    assert.ok(await page.getByRole('button',{name:'Show ASM',exact:true}).isDisabled());
    await page.locator('#analysis').focus();
    await page.keyboard.press('Shift+ArrowRight');
    assert.equal(await page.locator('.hex-selected').count(),4);
    await page.getByRole('textbox',{name:'Go to file offset (hex)'}).fill('0x1a');
    await page.getByRole('button',{name:'Go',exact:true}).click();
    assert.equal(await page.locator('.hex-selected').count(),2);
    assert.match(await page.locator('.hex-status').innerText(),/0x1a/);
    assert.deepEqual(errors,[]);
    await context.close();
  }
}finally{await browser.close();await new Promise(ok=>server.close(ok));}
