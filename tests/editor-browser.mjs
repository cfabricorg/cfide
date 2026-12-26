import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {start} from '../server/main.mjs';

const server=await start({cf:process.env.CFABRIC});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
try{
  const page=await browser.newPage({viewport:{width:1180,height:780},permissions:['clipboard-read','clipboard-write']});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(5000);
  await page.addInitScript(()=>localStorage.setItem('cfide.auto-build','false'));
  await page.goto('http://127.0.0.1:'+server.address().port);
  const editor=page.locator('.cm-content'),press=key=>page.keyboard.press(key);
  await page.waitForFunction(()=>document.querySelector('#backend').textContent.includes('Local compiler'));
  async function clickWord(name,button='left'){
    await page.waitForFunction(name=>document.querySelector('.cm-content').textContent.includes(name),name);
    const point=await editor.evaluate((el,name)=>{
      const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
      while(walker.nextNode()){
        const node=walker.currentNode,start=node.data.indexOf(name);
        if(start<0)continue;
        const range=new Range();range.setStart(node,start);range.setEnd(node,start+name.length);
        const r=range.getBoundingClientRect();
        return [r.x+r.width/2,r.y+r.height/2];
      }
    },name);
    await page.mouse.click(...point,{button});
  }
  await clickWord('sum');
  await press('Meta+f');
  await page.waitForSelector('#find-actions');
  await page.fill('.cm-search input[name=search]','sum');
  await page.click('#find-project');
  assert.equal(await page.inputValue('#project-query'),'sum');
  assert.match(await page.innerText('#project-matches'),/examples\/sum\.ts/);
  await page.keyboard.press('Escape');
  await clickWord('sum');await press('Meta+f');
  await page.click('[data-symbol=references]');
  await page.waitForSelector('#symbol-locations button');
  assert.equal(await page.locator('#symbol-locations button').count(),3);
  await page.locator('#symbol-locations button').last().click();
  await press('F2');
  await page.fill('#symbol-name','1bad');await press('Enter');
  await page.waitForSelector('#symbol-error');
  await page.fill('#symbol-name','total');await press('Enter');
  assert.equal((await editor.innerText()).match(/total/g).length,3);
  await press('ControlOrMeta+z');
  assert.equal((await editor.innerText()).match(/sum/g).length,3);

  await page.locator('#file-input').setInputFiles([
    {name:'calls.c',mimeType:'text/plain',buffer:Buffer.from('#include "defs.h"\nint main(void){return triple(2);}\n')},
    {name:'defs.h',mimeType:'text/plain',buffer:Buffer.from('static int triple(int n){return n*3;}\n')}]);
  await clickWord('triple');
  await press('F2');
  await page.waitForSelector('#symbol-name');
  assert.match(await page.innerText('#symbol-summary'),/CFLSP.*2 files/);
  await page.fill('#symbol-name','timesThree');await press('Enter');
  assert.match(await editor.innerText(),/timesThree\(2\)/);
  await press('ControlOrMeta+z');
  assert.match(await editor.innerText(),/triple\(2\)/);
  await press('ControlOrMeta+Shift+z');
  await clickWord('timesThree');await press('F12');
  await page.waitForFunction(()=>document.querySelector('#path').textContent==='defs.h');
  assert.match(await editor.innerText(),/static int timesThree/);

  await page.click('.brand');await page.check('#vi');await press('Escape');
  async function ex(command){
    await editor.focus();await page.keyboard.type(':'+command);await press('Enter');
  }
  await clickWord('timesThree');await ex('refs');
  await page.waitForSelector('#symbol-locations button');await press('Escape');
  await ex('grep timesThree');
  await page.waitForSelector('#project-matches button');
  assert.equal(await page.locator('#project-matches button').count(),2);
  await page.locator('#project-matches button').filter({hasText:'calls.c'}).click();
  await clickWord('timesThree');await ex('rename triple');
  await page.waitForSelector('#symbol-name');
  assert.equal(await page.inputValue('#symbol-name'),'triple');
  await press('Escape');
  await clickWord('timesThree');await page.keyboard.type('gd');
  await page.waitForFunction(()=>document.querySelector('#path').textContent==='defs.h');
  await ex('find return');
  await page.waitForSelector('.cm-search input[name=search]');
  assert.equal(await page.inputValue('.cm-search input[name=search]'),'return');
  assert.deepEqual(errors,[]);
  console.log('Editor: local references, rename, multi-file undo and CFLSP navigation');
}finally{
  await browser.close();server.close();
}
