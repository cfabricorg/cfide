import assert from 'node:assert/strict';

export async function desktopLayout(page){
  const pane=id=>page.locator('#'+id);
  const sizes=()=>page.evaluate(()=>Object.fromEntries(['files','work','inspect','output'].map(id=>{
    const {width,height}=document.getElementById(id).getBoundingClientRect();
    return [id,[width,height]];
  })));
  async function drag(id,dx,dy){
    const box=await pane(id).boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:5});await page.mouse.up();
  }
  const initial=await sizes();
  await drag('files-divider',70,0);
  assert.ok((await sizes()).files[0]>=initial.files[0]+65);
  let before=await sizes();
  await drag('editor-divider',-80,0);
  assert.ok((await sizes()).work[0]<before.work[0]-75);
  assert.ok((await sizes()).inspect[0]>before.inspect[0]+75);
  before=await sizes();
  await drag('output-divider',0,-70);
  assert.ok((await sizes()).output[1]>=before.output[1]+65);
  assert.ok((await sizes()).work[1]<before.work[1]-65);
  for(const [id,panel,axis] of [['files-divider','files',0],['editor-divider','work',0],['output-divider','output',1]]){
    const separator=pane(id);
    await separator.focus();await page.keyboard.press('Home');
    assert.equal((await sizes())[panel][axis],Number(await separator.getAttribute('aria-valuemin')));
    await page.keyboard.press('End');
    assert.equal((await sizes())[panel][axis],Number(await separator.getAttribute('aria-valuemax')));
    await page.keyboard.press(axis?'ArrowDown':'ArrowLeft');
    assert.equal((await sizes())[panel][axis],Number(await separator.getAttribute('aria-valuemax'))-16);
  }
  const saved=await sizes();
  await page.reload();await pane('editor').locator('.cm-content').waitFor();
  assert.deepEqual(await sizes(),saved);
  await pane('toggle-files').click();
  assert.ok(await pane('files').isHidden()&&await pane('files-divider').isHidden());
  await pane('toggle-files').click();
  assert.deepEqual(await sizes(),saved);
  for(const panel of ['files','work','inspect','output']){
    const button=page.locator('[data-maximize='+panel+']');
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'),'true');
    assert.ok(await pane(panel).isVisible());
    for(const other of ['files','work','inspect','output'].filter(id=>id!==panel))assert.ok(await pane(other).isHidden());
    await button.focus();await page.keyboard.press('Enter');
    assert.deepEqual(await sizes(),saved);
  }
  await page.click('.brand');await pane('reset-layout').click();
  assert.deepEqual(await sizes(),initial);

  const terminal=pane('terminal');
  const rows=()=>terminal.locator('.xterm-rows > div').count();
  const focus=()=>terminal.locator('.xterm-helper-textarea').evaluate(el=>el===document.activeElement);
  await terminal.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type('l');
  const handle=await terminal.locator('.xterm').elementHandle(),originalRows=await rows();
  const max=page.locator('[data-maximize=output]');
  await max.click();
  await page.waitForFunction(n=>document.querySelectorAll('#terminal .xterm-rows>div').length>n,originalRows);
  assert.ok(await focus());
  assert.ok(await pane('output-divider').isHidden());
  await max.click();
  await page.waitForFunction(n=>document.querySelectorAll('#terminal .xterm-rows>div').length===n,originalRows);
  assert.ok(await focus());
  assert.ok(await handle.evaluate(el=>el===document.querySelector('#terminal .xterm')));
  await page.keyboard.type('s');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#terminal').innerText.includes('examples/sum.py'));
  await drag('output-divider',0,-48);
  assert.ok(await focus());
  await page.waitForFunction(n=>document.querySelectorAll('#terminal .xterm-rows>div').length>n,originalRows);
  await page.click('.brand');await pane('reset-layout').click();
  await page.click('#clear');
}

export async function touchLayout(browser,url){
  const page=await browser.newPage({viewport:{width:1280,height:800},hasTouch:true});
  try{
    await page.addInitScript(()=>localStorage.setItem('cfide.auto-build','false'));
    await page.goto(url);await page.locator('.cm-content').waitFor();
    const separator=page.locator('#files-divider'),value=()=>separator.getAttribute('aria-valuenow').then(Number);
    const before=await value(),box=await separator.boundingBox();
    const session=await page.context().newCDPSession(page);
    const x=box.x+box.width/2,y=box.y+box.height/2;
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+60,y}]});
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    assert.ok(await value()>before+50);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await separator.isHidden());
    assert.ok(await page.locator('[data-maximize=work]').isHidden());
    await page.locator('#panels [data-view=files]').click();
    await page.locator('#files').waitFor({timeout:3000});
    await page.locator('#split').click();
    assert.ok(await page.locator('#work').isVisible()&&await page.locator('#output').isVisible());
    await page.locator('#divider').focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.locator('#divider').getAttribute('aria-valuenow'),'55');
    await page.setViewportSize({width:852,height:393});
    await page.waitForFunction(()=>document.querySelector('#output').offsetLeft>document.querySelector('#work').offsetLeft);
    await page.setViewportSize({width:1280,height:800});
    await page.waitForFunction(()=>document.querySelector('#files-divider').offsetWidth>0);
    assert.ok(await value()>before+50);
  }finally{await page.close();}
}
