// Exercise the real editor/UI and Wasm inspector with deterministic compiler
// replies. The real compiler and guest browser smoke tests run separately.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const root=resolve('dist');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm'};
const server=createServer(async(req,res)=>{
  try{
    const path=resolve(root,'.'+(req.url==='/'?'/index.html':req.url));
    if(!path.startsWith(root+'/'))throw Error();
    const body=await readFile(path);
    res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream'});
    res.end(req.method==='HEAD'?undefined:body);
  }catch{res.writeHead(404);res.end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
try{
  const page=await browser.newPage({viewport:{width:1280,height:800}}),requests=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  let release,hold=false,fail=false;
  await page.route('**/api/session',r=>r.fulfill({json:{token:'test',version:'test compiler',allowNativeRun:true}}));
  await page.route('**/api/build',async r=>{
    const req=r.request().postDataJSON();requests.push(req);
    const n=requests.length,shouldFail=fail;
    if(hold){hold=false;await new Promise(ok=>release=ok);}
    if(shouldFail)return r.fulfill({status:400,json:{error:'Compilation failed',output:'error in version '+n}});
    const binary=req.target.startsWith('emit/')?Buffer.from('IR version '+n):Buffer.from([0,97,115,109,1,0,0,0]);
    await r.fulfill({json:{name:'artifact',mode:'compiler version '+n,buildMs:1.25,binary:binary.toString('base64'),output:'diagnostics version '+n}});
  });
  const waitN=n=>page.waitForFunction(n=>document.querySelector('#metrics').textContent.includes('compiler version '+n),n);
  const fresh=()=>page.waitForFunction(()=>document.querySelector('#build-status').textContent==='Up to date');
  const stale=()=>page.locator('#build-status').getAttribute('data-stale');
  await page.goto('http://127.0.0.1:'+server.address().port);
  assert.ok(await page.isHidden('#build'));
  assert.ok(await page.isVisible('#run'));
  await waitN(1);await fresh();
  assert.match(await page.locator('#metrics').innerText(),/Compiler · 1.25 ms/);
  assert.match(await page.locator('#metrics').innerText(),/Queued · \d+ ms/);
  assert.match(await page.locator('#metrics').innerText(),/Wall · .* ms/);
  const editor=page.locator('.cm-content');
  await editor.focus();await page.keyboard.press('ControlOrMeta+End');
  hold=true;
  await page.keyboard.insertText(' ');await page.keyboard.insertText(' ');await page.keyboard.insertText(' ');
  assert.equal(await stale(),'true');
  assert.match(await page.locator('#metrics').innerText(),/compiler version 1/);
  await page.click('[data-pane=details]');assert.ok(await page.isVisible('#download'));await page.click('[data-pane=code]');await editor.focus();
  await page.waitForTimeout(100);
  assert.equal(requests.length,1);
  await page.waitForFunction(()=>document.querySelector('#build-status').textContent.includes('Auto-building'));
  for(let i=0;i<400&&requests.length<2;i++)await page.waitForTimeout(10);
  assert.equal(requests.length,2);
  // Change source, target and flags while the old request is still in flight.
  await page.keyboard.insertText('// latest');
  await page.click('#configure');
  await page.selectOption('#target','emit');await page.selectOption('#arch','LLVM');
  await page.click('#options summary');
  await page.getByLabel('--stats',{exact:true}).check();
  await page.keyboard.press('Escape');await editor.focus();
  await page.waitForTimeout(350);
  assert.equal(requests.length,2);
  release();await waitN(3);await fresh();
  assert.equal(requests.length,3);
  assert.ok(requests.every(r=>!r.run));
  assert.equal(requests[2].target,'emit/LLVM/LLVM IR');assert.ok(requests[2].flags.includes('--stats'));
  assert.match(Buffer.from(requests[2].files.find(([p])=>p==='main.c')[1],'base64').toString(),/latest/);
  assert.match(await page.locator('#analysis').innerText(),/IR version 3/);
  assert.ok(await editor.evaluate(el=>document.activeElement===el));
  assert.doesNotMatch(await page.locator('#terminal').innerText(),/diagnostics version/);
  // A failure updates only diagnostics and keeps the previous artifact.
  fail=true;await page.keyboard.insertText('invalid');
  await page.waitForFunction(()=>document.querySelector('#build-status').textContent.includes('Build failed'));
  assert.equal(await stale(),'true');
  assert.match(await page.locator('#analysis').innerText(),/IR version 3/);
  assert.match(await page.locator('#build-output').textContent(),/error in version 4/);
  fail=false;await page.keyboard.insertText(' ');
  await waitN(5);await fresh();
  // Editing a header keeps the selected translation unit.
  await page.locator('#file-input').setInputFiles({name:'common.h',mimeType:'text/plain',buffer:Buffer.from('#define N 42')});
  await waitN(6);await fresh();
  assert.equal(requests[5].path,'main.c');
  await editor.focus();await page.keyboard.press('ControlOrMeta+End');await page.keyboard.insertText('0');
  await waitN(7);await fresh();
  assert.equal(requests[6].path,'main.c');
  // Turning auto-build off cancels the debounce and persists across reload.
  await page.click('.brand');
  // Exercise edit + disable in one in-page operation, rather than racing
  // the 300 ms debounce with multiple Playwright actionability checks.
  const queued=await page.evaluate(async()=>{
    document.querySelector('.cm-content').focus();
    document.execCommand('insertText',false,' ');
    await new Promise(requestAnimationFrame);
    const queued=document.querySelector('#build-status').textContent.includes('queued');
    document.querySelector('#auto-build').click();
    return queued;
  });
  assert.ok(queued);
  await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('#build'));
  await page.waitForTimeout(400);assert.equal(requests.length,7);
  await page.click('#build');await waitN(8);await fresh();
  await page.reload();await page.waitForFunction(()=>document.querySelector('#backend').textContent.includes('Local compiler'));
  assert.ok(await page.isVisible('#build'));
  await page.click('.brand');assert.equal(await page.isChecked('#auto-build'),false);
  await page.check('#auto-build');await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#build'));
  await waitN(9);await fresh();
  assert.deepEqual(errors,[]);
  console.log('Live build browser: debounce, version gating, focus, errors, dependency edits, preference and manual build');
}finally{await browser.close();await new Promise(ok=>server.close(ok));}
