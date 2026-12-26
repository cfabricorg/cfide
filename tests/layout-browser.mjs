import assert from 'node:assert/strict';

export async function openExample(page,path){
  await page.click('#examples');
  await page.locator('#example-gallery [data-example='+JSON.stringify(path)+']').click();
}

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
  assert.ok(await pane('toggle-files').locator('svg').isVisible());
  const filesButton=await pane('toggle-files').boundingBox();
  assert.ok(filesButton.x+filesButton.width<=(await pane('tabs').boundingBox()).x);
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
  await page.click('[data-maximize=work]');
  assert.equal(await pane('toggle-files').getAttribute('aria-expanded'),'false');
  await pane('toggle-files').click();
  assert.deepEqual(await sizes(),saved);
  await page.click('.brand');await pane('reset-layout').click();
  assert.deepEqual(await sizes(),initial);

  const terminal=pane('terminal');
  const rows=()=>terminal.locator('.xterm-rows > div').count();
  const focus=()=>terminal.locator('.xterm-helper-textarea').evaluate(el=>el===document.activeElement);
  // Reset changes the grid synchronously. xterm fits and draws the new
  // rows on subsequent frames, so don't record the previous layout's count.
  await page.waitForFunction(()=>{
    const pane=document.querySelector('#terminal'),rows=pane.querySelector('.xterm-rows');
    const height=rows.firstElementChild?.offsetHeight;
    return height>0&&rows.childElementCount===Math.floor(pane.clientHeight/height);
  });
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
    await page.locator('.cm-content').focus();
    assert.ok(await page.locator('#panels').isVisible());
    // Safari shrinks the visual viewport while the editor keeps focus.
    await page.evaluate(()=>{
      Object.defineProperty(visualViewport,'height',{value:400,configurable:true});
      visualViewport.dispatchEvent(new Event('resize'));
    });
    assert.ok(await page.locator('#panels').isHidden());
    assert.equal(await page.locator('#editor').evaluate(el=>el.getBoundingClientRect().bottom),400);
    await page.evaluate(()=>{
      delete visualViewport.height;
      visualViewport.dispatchEvent(new Event('resize'));
    });
    assert.ok(await page.locator('#panels').isVisible());
    await page.locator('#panels [data-view=files]').click();
    await page.locator('#files').waitFor({timeout:3000});
    await page.click('#examples');await page.click('#new-file');
    await page.locator('#new-file-path').fill('main.c');
    await page.getByRole('button',{name:'Create',exact:true}).click();
    assert.ok(await page.locator('#new-file-error').isVisible());
    await page.locator('#new-file-path').fill('notes/new.c');
    await page.getByRole('button',{name:'Create',exact:true}).click();
    assert.equal(await page.locator('#path').textContent(),'notes/new.c');
    assert.ok(await page.locator('#new-file-dialog').isHidden());
    await page.locator('#panels [data-view=files]').click();
    await page.click('#examples');
    const picker=page.waitForEvent('filechooser');await page.locator('#file-input').click();
    await (await picker).setFiles({name:'imported.txt',mimeType:'text/plain',buffer:Buffer.from('imported')});
    await page.waitForFunction(()=>document.querySelector('#path').textContent==='imported.txt');
    await page.locator('#panels [data-view=files]').click();
    await page.click('#examples');await page.click('#url');
    await page.route('https://example.test/example.c',route=>route.fulfill({body:'int main(){return 0;}',headers:{'access-control-allow-origin':'*'}}));
    await page.locator('#url-input').fill('https://example.test/example.c');
    await page.locator('#url-form button[type=submit]').click();
    await page.waitForFunction(()=>document.querySelector('#path').textContent==='example.c');
    await page.locator('#panels [data-view=files]').click();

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

    await page.click('#examples');
    const gallery=page.locator('#example-gallery');
    assert.ok(await gallery.isVisible());
    await page.locator('#example-search').fill('mandelbrot');
    assert.equal(await gallery.locator('.example-card:visible').count(),1);
    await page.waitForFunction(()=>{const img=document.querySelector('[data-example="examples/mandelbrot.c"] img');return img.complete&&img.naturalWidth>0;});
    await page.locator('#close-gallery').focus();
    await page.keyboard.press('Escape');
    await gallery.waitFor({state:'hidden'});
    await openExample(page,'examples/mandelbrot.c');
    await page.click('#run');
    const screen=page.locator('#screen');
    await screen.waitFor();
    const frame=await screen.boundingBox(),cx=frame.x+frame.width/2,cy=frame.y+frame.height/2;
    const pinch=(type,d)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:d?
      [{x:cx-d,y:cy,id:1},{x:cx+d,y:cy,id:2}]:[]});
    await pinch('touchStart',30);
    await pinch('touchMove',60);
    await pinch('touchEnd',0);
    assert.ok((await screen.boundingBox()).width>frame.width*1.9);
    assert.equal(await page.evaluate(()=>visualViewport.scale),1);
    await page.mouse.dblclick(cx,cy);
    assert.equal((await screen.boundingBox()).width,frame.width);
    const wheel=(x,y)=>session.send('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY:-80,modifiers:2});
    await wheel(cx,cy);
    await page.waitForFunction(()=>document.querySelector('#image-view').classList.contains('zoomed'));
    const zoomed=await screen.boundingBox();
    await page.mouse.move(cx,cy);await page.mouse.down();
    await page.mouse.move(cx,cy+25);await page.mouse.up();
    assert.ok((await screen.boundingBox()).y>zoomed.y+20);
    await wheel(20,20);
    assert.equal((await screen.boundingBox()).width,zoomed.width);
    await page.keyboard.press('ControlOrMeta+0');
    assert.equal((await screen.boundingBox()).width,frame.width);
    assert.deepEqual(await screen.evaluate(c=>[c.width,c.height]),[512,352]);
  }finally{await page.close();}
}
