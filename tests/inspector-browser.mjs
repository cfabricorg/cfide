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
const server=await start({cf:process.env.CFABRIC||process.execPath});
const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
try{
  for(const mobile of [false,true]){
    const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:800},hasTouch:mobile,isMobile:mobile,permissions:['clipboard-read','clipboard-write']});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/api/build',r=>r.fulfill({json:response}));
    await page.goto(url);
    await page.waitForFunction(()=>document.querySelector('#backend').textContent.includes('Local compiler'));
    assert.ok(await page.locator('#build').isHidden());
    assert.ok(await page.getByRole('button',{name:'Run',exact:true}).locator('svg').isVisible());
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
    if(!mobile){
      await cell(0).click({button:'right'});
      const menu=page.getByRole('menu');
      await menu.getByRole('menuitem',{name:'Copy offset'}).click();
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'0x0');
      await cell(24).click({button:'right'});
      await menu.getByRole('menuitem',{name:'Show ASM'}).click();
      await page.locator('#analysis .instruction[data-addr="0x18"]').click({button:'right'});
      await menu.getByRole('menuitem',{name:'Copy address'}).click();
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'0x18');
      await page.click('[data-pane=bytes]');
    }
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
      await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.up();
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
    assert.ok(await page.isHidden('#target'));
    await page.getByRole('button',{name:'Build target and options'}).click();
    await page.click('#options summary');
    assert.ok(await page.getByLabel('--wasm-names',{exact:true}).isChecked());
    assert.equal(await page.locator('#settings').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#settings').isHidden());
    assert.deepEqual(errors,[]);
    await context.close();
  }
  if(process.env.CFABRIC){
    const page=await browser.newPage({viewport:{width:1180,height:780}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      localStorage.setItem('cfide.auto-build','false');
      window.webkit={messageHandlers:{cfideHost:{postMessage:boxes=>window.rects=boxes}}};
    });
    await page.goto(url);
    await page.waitForFunction(()=>document.querySelector('#backend').textContent.includes('Local compiler')&&window.rects);
    // The host needs exclusions even if the pointer has never moved.
    for(const width of [1180,800,1280]){
      await page.setViewportSize({width,height:780});
      await page.waitForFunction(()=>window.rects[0][2]===innerWidth);
      assert.equal(await page.evaluate(()=>{
        const [header,...controls]=window.rects;
        const excluded=(x,y)=>controls.some(([l,t,w,h])=>x>=l&&x<l+w&&y>=t&&y<t+h);
        const rect=id=>document.querySelector(id).getBoundingClientRect();
        return header[3]===rect('header').height&&!excluded(400,15)&&
          ['.brand','#run','#configure'].every(id=>{
            const r=rect(id);return excluded(r.x+r.width/2,r.y+r.height/2);
          });
      }),true);
    }
    await page.click('#configure');
    await page.selectOption('#target','linux');
    await page.selectOption('#arch','x64');
    await page.selectOption('#format','Object');
    await page.click('#options summary');
    assert.ok(await page.evaluate(()=>document.querySelector('#settings').getBoundingClientRect().top>=
      document.querySelector('header').getBoundingClientRect().bottom));
    await page.getByLabel('-g',{exact:true}).check();
    await page.keyboard.press('Escape');
    await page.click('#build');
    await page.waitForFunction(()=>document.querySelector('#build-status').textContent==='Up to date');
    const highlight=page.locator('.cm-source-line');
    const cell=n=>page.locator('.hex-cell[data-offset="'+n+'"]').first();
    const offsets=page.locator('#analysis button.offset');
    const tool=await page.locator('#metrics').textContent();
    const source=page.locator('.cm-line');
    await source.filter({hasText:'int sum = 0'}).click();
    if(tool.includes('Tool · r2')){
      assert.match(await page.locator('.instruction.current .offset').first().getAttribute('title'),/main.c:4/);
      await page.click('[data-pane=pseudo]');
      await source.filter({hasText:'return 0'}).click();
      assert.match(await page.locator('.instruction.current .offset').first().getAttribute('title'),/main.c:8/);
      assert.match(await page.innerText('.mapping-status'),/File 0x[0-9a-f]+ · 0x[0-9a-f]{2}/);
      await page.click('[data-pane=code]');
    }else if(tool.includes('Tool · objdump')){
      assert.match(await page.locator('.offset.current').getAttribute('title'),/main.c:4/);
    }
    if(/Tool · (r2|objdump)/.test(tool)){
      await offsets.first().click();
      assert.match(await highlight.innerText(),/int sum = 0/);
    }
    if(tool.includes('Tool · r2')){
      await page.click('[data-pane=pseudo]');
      await offsets.last().click();
      assert.match(await highlight.innerText(),/return 0/);
      assert.equal(await page.locator('[data-pane=code]').getAttribute('class'),'selected');
    }
    await page.click('[data-pane=bytes]');
    await source.filter({hasText:'int sum = 0'}).click();
    assert.match(await page.innerText('.hex-status'),/1 B .*main.c:4/);
    await page.keyboard.press('ArrowDown');
    assert.match(await page.innerText('.hex-status'),/main.c:5/);
    await source.filter({hasText:'#include'}).click();
    assert.equal(await page.locator('.hex-selected').count(),0);
    await cell(0).click();
    assert.equal(await highlight.count(),0);
    const start=Number(await page.locator('.hex-code[data-offset]').first().getAttribute('data-offset'));
    await cell(start+1).click();
    assert.match(await highlight.innerText(),/int sum = 0/);
    await page.locator('.hex-offset').first().click();
    assert.equal(await highlight.count(),0);
    await page.locator('.hex-offset').filter({hasText:'0x'+start.toString(16).padStart(8,'0')}).click();
    assert.match(await highlight.innerText(),/int sum = 0/);
    await source.filter({hasText:'return 0'}).click();
    await page.keyboard.insertText(' ');
    assert.equal(await page.locator('.hex-selected').count(),0);
    await cell(start).click();
    assert.equal(await highlight.count(),0);
    assert.deepEqual(errors,[]);
    await page.close();
  }
}finally{await browser.close();await new Promise(ok=>server.close(ok));}
