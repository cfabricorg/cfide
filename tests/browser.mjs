import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {start} from '../server/main.mjs';
const cf=process.env.CFABRIC;if(!cf)throw Error('Set CFABRIC to a real compiler');
const server=await start({cf,allowNativeRun:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
try {
  const page=await browser.newPage({viewport:{width:1280,height:800}}), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(()=>document.querySelector('#backend').textContent.includes('Local compiler'));
  await page.getByRole('button',{name:'Run',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#metrics').textContent.includes('Run'));
  assert.match(await page.locator('#analysis').innerText(),/\(module/);
  assert.match(await page.locator('#terminal').innerText(),/5050/);
  await page.getByRole('button',{name:'Bytes',exact:true}).click();assert.match(await page.locator('#analysis').innerText(),/00 61 73 6d/);
  await page.locator('#target').selectOption('native');await page.getByRole('button',{name:'Run',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#metrics').textContent.includes('Native compiler / host'));
  await page.locator('#file-input').setInputFiles({name:'demo.py',mimeType:'text/plain',buffer:Buffer.from('def run():\n    return 42\n')});
  await page.waitForFunction(()=>document.querySelector('#path').textContent==='demo.py');
  await page.waitForFunction(()=>document.querySelector('#saved').textContent==='Saved locally');
  await page.reload();await page.waitForFunction(()=>document.querySelector('#path').textContent==='demo.py');
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);console.log('Browser smoke: real build/run, WAT/hex, import/persistence, mobile layout');
} finally {await browser.close();await new Promise(ok=>server.close(ok));}
