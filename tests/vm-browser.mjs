import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const root=resolve('dist');
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css'};
const base='/cfide/';
const server=createServer(async(req,res)=>{
  try {
    if(!req.url.startsWith(base))throw Error();
    const path=resolve(root,req.url.slice(base.length)||'index.html');
    if(!path.startsWith(root+'/'))throw Error();
    const bytes=await readFile(path);
    res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream'});
    res.end(req.method==='HEAD'?undefined:bytes);
  } catch {res.writeHead(404);res.end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
try {
  const page=await browser.newPage({viewport:{width:1280,height:800}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}${base}`);
  await page.waitForFunction(()=>document.querySelector('#backend').textContent.includes('RISC-V Linux'));
  async function run(expected,target='wasm'){
    await page.locator('#clear').click();await page.locator('#target').selectOption(target);await page.locator('#run').click();
    await page.waitForFunction(()=>document.querySelector('#run').disabled,{},{timeout:10000});
    await page.waitForFunction(()=>!document.querySelector('#run').disabled,{},{timeout:120000});
    await page.waitForFunction(pattern=>new RegExp(pattern).test(document.querySelector('#terminal').innerText),expected.source);
    const terminal=await page.locator('#terminal').innerText();assert.match(terminal,expected);console.log(terminal.slice(-300));
    assert.match(await page.locator('#metrics').innerText(),/Emulated RV64 compiler/);
  }
  await run(/main\(\) → 5050/);
  await page.getByRole('button',{name:'examples/sum.ts',exact:true}).click();await run(/run\(\) → 5050/);
  await page.getByRole('button',{name:'examples/sum.py',exact:true}).click();await run(/run\(\) → 5050/);
  await page.getByRole('button',{name:'main.c',exact:true}).first().click();await run(/Guest exit: 186/,'native');
  await page.locator('#target').selectOption('windows');
  await page.locator('#arch').selectOption('arm64');
  await page.locator('#format').selectOption('Object');
  await page.locator('[data-pane=bytes]').click();
  await page.locator('#build').click();
  await page.locator('#download').waitFor({timeout:120000});
  assert.match(await page.locator('#analysis').innerText(),/64 aa/);
  await page.locator('#clear').click();await page.locator('#shell').click();await page.waitForFunction(()=>document.querySelector('#terminal').innerText.includes('Last build: /tmp/program'),{},{timeout:60000});
  await page.locator('#terminal .xterm').click();await page.keyboard.type('uname -m');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#terminal').innerText.includes('riscv64'),{},{timeout:15000});await page.locator('#shell').click();assert.deepEqual(errors,[]);
  console.log('Static browser smoke: C/TS/Python → Wasm, native RV64 execution, real Unix shell');
} finally {await browser.close();await new Promise(ok=>server.close(ok));}
