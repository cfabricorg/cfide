import assert from 'node:assert/strict';
import {unzipSync} from 'fflate';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
const root=resolve('dist');
const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.css':'text/css'};
const base='/cfide/';
let app;
const server=createServer(async(req,res)=>{
  try {
    if(!req.url.startsWith(base))throw Error();
    const path=resolve(root,req.url.slice(base.length)||'index.html');
    if(!path.startsWith(root+'/'))throw Error();
    const bytes=app?app[path.slice(root.length+1)]:await readFile(path);
    if(!bytes)throw Error();
    if(app&&path.endsWith('.gz'))res.setHeader('Content-Encoding','gzip');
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
  // Default live builds use the real compiler, reuse the same guest after
  // editing, retain the previous artifact, and never run the program.
  assert.ok(await page.isHidden('#build'));
  await page.waitForFunction(()=>document.querySelector('#build-status').textContent==='Up to date',null,{timeout:120000});
  assert.match(await page.locator('#metrics').innerText(),/Guest build.*ms/);
  assert.match(await page.locator('#build-output').textContent(),/Booting reusable RISC-V Linux/);
  assert.doesNotMatch(await page.locator('#program-output').textContent(),/Sum = 5050/);
  const editor=page.locator('.cm-content');
  await editor.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.insertText('invalid!\n');
  assert.equal(await page.locator('#build-status').getAttribute('data-stale'),'true');
  await page.waitForFunction(()=>document.querySelector('#build-status').textContent.includes('Build failed'),null,{timeout:120000});
  assert.ok(await page.isVisible('#download'));
  assert.doesNotMatch(await page.locator('#build-output').textContent(),/Booting reusable RISC-V Linux/);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(()=>document.querySelector('#build-status').textContent==='Up to date',null,{timeout:120000});
  assert.doesNotMatch(await page.locator('#build-output').textContent(),/Booting reusable RISC-V Linux/);
  assert.ok(await editor.evaluate(el=>document.activeElement===el));
  await page.click('.brand');await page.uncheck('#auto-build');await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('#build'));

  async function run(expected,target='wasm'){
    await page.locator('#clear').click();await page.locator('#target').selectOption(target);await page.locator('#run').click();
    await page.waitForFunction(()=>document.querySelector('#run').disabled,{},{timeout:10000});
    await page.waitForFunction(()=>!document.querySelector('#run').disabled,{},{timeout:120000});
    await page.waitForFunction(pattern=>new RegExp(pattern).test(document.querySelector('#program-output').innerText),expected.source);
    const terminal=await page.locator('#program-output').innerText();assert.match(terminal,expected);console.log(terminal.slice(-300));
    assert.match(await page.locator('#metrics').innerText(),/Emulated RV64 compiler/);
  }
  await page.click('#lsp-check');
  await page.waitForFunction(()=>document.querySelector('#lsp-status').textContent.includes('0 diagnostics'),null,{timeout:90000});
  assert.match(await page.locator('#lsp-results').innerText(),/main/);
  await run(/Sum = 5050/);
  const pane=async name=>{
    await page.locator('[data-pane='+name+']').click();
    return page.innerText('#analysis');
  };
  async function checkMappedInstruction(){
    const offsets=page.locator('#analysis button.offset');
    let found=false;
    for(let i=0;i<await offsets.count();i++){
      await offsets.nth(i).click();
      if(await page.getByRole('button',{name:'Show bytes',exact:true}).isEnabled()){found=true;break;}
    }
    assert.ok(found,'real r2 instruction has a verified file mapping');
    const fn=await page.inputValue('#function');
    await page.getByRole('button',{name:'Show bytes',exact:true}).click();
    assert.ok(await page.locator('.hex-selected').count()>=2);
    await page.getByRole('button',{name:'Show ASM',exact:true}).click();
    assert.equal(await page.inputValue('#function'),fn);
    assert.ok(await page.locator('.instruction.current').count());
  }
  assert.match(await pane('asm'),/i64.const/);
  await checkMappedInstruction();
  assert.match(await pane('pseudo'),/entry0|main/);
  assert.match(await page.inputValue('#function'),/^0x/);
  assert.ok(await page.locator('#analysis button.offset').count());
  await page.locator('#analysis button.offset').first().click();
  assert.ok(await page.isVisible('#columns'));
  await page.uncheck('#lines');
  await page.uncheck('#bytes');
  assert.equal(await page.locator('#analysis .raw,#analysis .flow').count(),0);
  assert.ok(await page.locator('#analysis .keyword').count());
  await page.click('[data-pane=r2]');
  await page.waitForFunction(()=>document.querySelector('#r2-shell').innerText.includes('[0x'),null,{timeout:60000});
  await page.keyboard.type('p8 4 @ 0');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#r2-shell').innerText.includes('0061736d'));
  await page.click('#close-r2');
  await page.click('[data-console=terminal]');
  assert.ok(await page.isVisible('#output #terminal'));
  await page.getByRole('button',{name:'examples/sum.ts',exact:true}).click();await run(/Sum = 5050/);
  await page.getByRole('button',{name:'examples/sum.py',exact:true}).click();await run(/Sum = 5050/);
  await page.selectOption('#examples','examples/factorial.pl');
  await run(/720/);
  await page.getByRole('button',{name:'main.c',exact:true}).first().click();await run(/Guest exit: 0/,'native');
  assert.match(await pane('code'),/\b(ret|addi)\b/);
  await checkMappedInstruction();
  assert.match(await pane('pseudo'),/main|entry0/);
  await page.locator('#target').selectOption('windows');
  await page.locator('#arch').selectOption('arm64');
  await page.locator('#format').selectOption('Object');
  await page.locator('[data-pane=bytes]').click();
  await page.locator('#build').click();
  await page.waitForFunction(()=>document.querySelector('#build-status').textContent==='Up to date',null,{timeout:120000});
  assert.match(await page.locator('#analysis').innerText(),/64 aa/);
  assert.match(await pane('code'),/mov x/);
  assert.match(await pane('pseudo'),/reloc.printf/);
  await page.click('[data-console=terminal]');
  await page.locator('#terminal .xterm').click();
  await page.keyboard.type('r2 pdc');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#terminal').innerText.includes('reloc.printf'));
  await page.locator('#clear').click();await page.locator('#shell').click();await page.waitForFunction(()=>document.querySelector('#terminal').innerText.includes('Last build: /tmp/program'),{},{timeout:60000});
  await page.locator('#terminal .xterm').click();await page.keyboard.type('r2 -v');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#terminal').innerText.includes('radare2 6.'),{},{timeout:15000});
  const terminal=page.locator('#terminal'),max=page.locator('[data-maximize=output]');
  const rows=()=>terminal.locator('.xterm-rows > div').count();
  const focus=()=>terminal.locator('.xterm-helper-textarea').evaluate(el=>el===document.activeElement);
  const shellOutput=pattern=>page.waitForFunction(source=>new RegExp(source).test(document.querySelector('#terminal').innerText),pattern.source);
  const send=async text=>{await page.keyboard.type(text);await page.keyboard.press('Enter');};
  await send('export CFIDE_LAYOUT_TEST=kept; seq 150');
  await shellOutput(/149\s+150\s+\/project #/);
  const originalRows=await rows();
  await terminal.hover();await page.mouse.wheel(0,-1500);
  // Wait until the viewport is sufficiently far above the live prompt to
  // accommodate the larger pane without clamping the top line to the bottom.
  await page.waitForFunction(()=>{
    const first=document.querySelector('#terminal .xterm-rows > div').innerText.trim();
    return /^\d+$/.test(first)&&Number(first)<90;
  });
  const anchor=await terminal.locator('.xterm-rows > div').first().innerText();
  await max.click();
  await page.waitForFunction(n=>document.querySelectorAll('#terminal .xterm-rows>div').length>n,originalRows);
  assert.ok(await focus());
  assert.equal(await terminal.locator('.xterm-rows > div').first().innerText(),anchor);
  await max.click();
  await page.waitForFunction(n=>document.querySelectorAll('#terminal .xterm-rows>div').length===n,originalRows);
  assert.equal(await terminal.locator('.xterm-rows > div').first().innerText(),anchor);
  await send('echo "$CFIDE_LAYOUT_TEST"; stty size');
  await shellOutput(new RegExp('kept\\s+'+originalRows+' \\d+\\s+\\/project #'));
  await send('vi');
  await shellOutput(/No file/);
  await page.keyboard.type('ilayout test');
  await shellOutput(/layout test/);
  await max.click();
  await page.waitForFunction(n=>document.querySelectorAll('#terminal .xterm-rows>div').length>n,originalRows);
  assert.ok(await focus()&&await terminal.locator('.xterm.alternate').count());
  await shellOutput(/layout test/);
  await max.click();
  await page.waitForFunction(n=>document.querySelectorAll('#terminal .xterm-rows>div').length===n,originalRows);
  await page.keyboard.press('Escape');
  await send(':q!');
  await shellOutput(/\/project #\s*$/);
  await send('echo "$CFIDE_LAYOUT_TEST"');
  await shellOutput(/kept\s+\/project #/);
  await page.locator('#shell').click();assert.deepEqual(errors,[]);
  await page.locator('#file-input').setInputFiles({name:'ask.c',mimeType:'text/plain',
    buffer:Buffer.from('#include <stdio.h>\nint main(void){char name[64];printf("Name? ");if(fgets(name,sizeof(name),stdin))printf("Hello %s",name);return 0;}')});
  await page.waitForFunction(()=>document.querySelector('#path').textContent==='ask.c');
  await page.selectOption('#target','native');
  await page.click('#run');
  await page.waitForFunction(()=>document.querySelector('#program-output').innerText.includes('Name?'),{},{timeout:60000});
  await page.keyboard.type('Pancake');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#program-output').innerText.includes('Hello Pancake'));
  await page.waitForFunction(()=>!document.querySelector('#run').disabled);
  assert.ok(await page.locator('#examples option').count()>=43);
  await page.selectOption('#examples','examples/list.vm.wren');
  assert.equal(await page.inputValue('#format'),'Wren VM');
  assert.ok(await page.isDisabled('#build'));
  await page.click('#run');
  await page.waitForFunction(()=>document.querySelector('#program-output').innerText.includes('1, 4, 9, 16'),{},{timeout:60000});
  await page.waitForFunction(()=>!document.querySelector('#run').disabled);
  assert.equal(await page.locator('#build-status').getAttribute('data-stale'),'true');
  await page.selectOption('#examples','examples/scale.micro.py');
  assert.ok(await page.isDisabled('#run'));
  await page.click('#build');
  await page.waitForFunction(()=>document.querySelector('#build-status').textContent==='Up to date',null,{timeout:120000});
  assert.match(await pane('code'),/module scale /);
  await page.selectOption('#examples','examples/mandelbrot.c');
  await page.click('#run');
  await page.locator('#screen').waitFor({timeout:60000});
  assert.equal(await page.locator('#screen').evaluate(canvas=>{
    const ctx=canvas.getContext('2d');
    return canvas.width===512&&canvas.height===352&&ctx.getImageData(0,0,1,1).data[2]>150&&
      ctx.getImageData(256,176,1,1).data[2]<40;
  }),true);
  assert.match(await pane('asm'),/0x/);
  assert.ok(await page.isHidden('#screen'));
  await pane('image');
  const png=page.waitForEvent('download');
  await page.click('#png');
  assert.equal((await png).suggestedFilename(),'frame.png');
  console.log('Static browser smoke: C/TS/Python → Wasm, native RV64 execution, real Unix shell');
  // Serve the phone entirely from the Webxdc archive, with HTTP gzip decoding.
  app=unzipSync(await readFile(resolve(root,'cfide.xdc')));
  assert.ok(app['manifest.toml']&&!app['cfide.xdc']);
  const phone=await browser.newPage({viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  phone.on('pageerror',e=>errors.push(e.message));
  await phone.addInitScript(()=>localStorage.setItem('cfide.auto-build','false'));
  await phone.goto(page.url());
  assert.ok(await phone.locator('html[data-webxdc]').count());
  const tap=selector=>phone.locator(selector).tap();
  const output=pattern=>phone.waitForFunction(source=>new RegExp(source).test(document.querySelector('#terminal').innerText),pattern.source);
  await phone.locator('#editor .cm-content').waitFor();
  await tap('#panels [data-view=files]');
  await tap('#tree [aria-label="examples/sum.py"]');
  assert.match(await phone.innerText('#editor'),/def sum_to/);
  await tap('#split');
  assert.ok(await phone.isVisible('#work')&&await phone.isVisible('#output'));
  await phone.setViewportSize({width:852,height:393});
  await phone.waitForFunction(()=>document.querySelector('#output').offsetLeft>document.querySelector('#work').offsetLeft);
  await phone.setViewportSize({width:393,height:852});
  await phone.waitForFunction(()=>document.querySelector('#output').offsetTop>document.querySelector('#work').offsetTop);
  await tap('#split');
  await tap('#panels [data-view=work]');
  await phone.locator('#editor .cm-content').focus();
  await phone.keyboard.press('Control+Home');
  await phone.keyboard.type('# fresh edit');
  await phone.keyboard.press('Enter');
  await tap('#panels [data-view=output]');
  await tap('#shell');
  // The keyboard opens immediately, while the guest is still loading.
  await phone.keyboard.type('head -1 examples/sum.py');
  await phone.keyboard.press('Enter');
  await output(/\n# fresh edit\s+\/project # /);
  async function checkRows(){
    const rows=await phone.locator('#terminal .xterm-rows > div').count();
    await phone.keyboard.type('stty size');
    await phone.keyboard.press('Enter');
    await output(new RegExp('\\n'+rows+' \\d+\\s+\/project #'));
    return rows;
  }
  const full=await checkRows();
  // Simulate Safari opening the keyboard without resizing the layout viewport.
  await phone.evaluate(()=>{
    Object.defineProperties(visualViewport,{height:{value:360},offsetTop:{value:40}});
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await phone.waitForFunction(n=>document.querySelectorAll('#terminal .xterm-rows > div').length<n,full);
  assert.ok(await checkRows()<full);
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollHeight<=innerHeight&&
    document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#keys').getBoundingClientRect().bottom===400),true);
  await tap('[data-key=A]');
  await output(/\/project # stty size\s*$/);
  await tap('#ctrl');
  await phone.keyboard.insertText('c');
  await output(/\/project #\s*$/);
  assert.equal(await phone.getAttribute('#ctrl','aria-pressed'),'false');
  await phone.keyboard.type('seq 100');
  await phone.keyboard.press('Enter');
  await output(/99\s+100\s+\/project #/);
  const bar=phone.locator('#terminal .scrollbar.vertical');
  await bar.waitFor();
  assert.equal(await bar.evaluate(el=>getComputedStyle(el).opacity),'1');
  await phone.keyboard.type('vi');
  await phone.keyboard.press('Enter');
  await output(/No file/);
  assert.ok(await phone.isHidden('#terminal .scrollbar.vertical'));
  await phone.keyboard.type('ix');
  await output(/Modified/);
  await tap('[data-key=esc]');
  await output(/- No file/);
  await phone.keyboard.type(':q!');
  await phone.keyboard.press('Enter');
  await output(/\/project #\s*$/);
  await bar.waitFor();
  await phone.keyboard.type('r2 -N main.c');
  await phone.keyboard.press('Enter');
  await output(/\[0x/);
  await phone.keyboard.type('V');
  await phone.keyboard.press('Enter');
  await bar.waitFor({state:'hidden'});
  await phone.keyboard.type('q');
  await bar.waitFor();
  await phone.keyboard.type('q');
  await phone.keyboard.press('Enter');
  await output(/\/project #\s*$/);
  await tap('#keyboard');
  await tap('#panels [data-view=work]');
  assert.ok(await phone.isEnabled('#build')&&await phone.isEnabled('#run'));
  // The Linux VM and its history survive a build and run in separate workers.
  await tap('#panels [data-view=output]');
  await phone.locator('#terminal .xterm').tap();
  await phone.keyboard.type('echo preserved > session.txt');
  await phone.keyboard.press('Enter');
  await output(/\/project #\s*$/);
  await tap('#keyboard');
  await tap('#panels [data-view=work]');
  await tap('#run');
  await phone.waitForFunction(()=>document.querySelector('#program-output').innerText.includes('Sum = 5050'),null,{timeout:120000});
  await phone.waitForFunction(()=>!document.querySelector('#run').disabled,null,{timeout:120000});
  await tap('[data-console=terminal]');
  assert.equal(await phone.innerText('#shell'),'Close shell');
  await phone.locator('#terminal .xterm').tap();
  await phone.keyboard.type('cat session.txt');
  await phone.keyboard.press('Enter');
  await output(/\npreserved\s+\/project #/);
  assert.deepEqual(errors,[]);
  console.log('Touch workspace: rotation, keyboard viewport, Linux rows, history, Ctrl+C and vi Escape');
} finally {await browser.close();await new Promise(ok=>server.close(ok));}
