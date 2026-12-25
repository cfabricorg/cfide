import {EditorView, basicSetup} from 'codemirror';
import {vim,Vim} from '@replit/codemirror-vim';
import {EditorState,Compartment} from '@codemirror/state';
import {HighlightStyle, syntaxHighlighting} from '@codemirror/language';
import {tags} from '@lezer/highlight';
import {keymap} from '@codemirror/view';
import {mode,assistance,renameEdits} from './symbols.js';
import {Terminal} from '@xterm/xterm';
import {FitAddon} from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './style.css';
import {showPanel,shellKeys,scrollback} from './mobile.js';
import {MAX_BYTES, MAX_FILES, validPath, validate, unpack, pack, isText, defaultFiles, database, restore, save, encoder, decoder} from './project.js';
import {inspector} from './inspector.js';
import {hex,isWasm} from './binary.js';
import {resolveBuild} from './targets.js';
import {example} from './examples.js';
import {compilerControls} from './controls.js';
import {workerCall} from './worker-client.js';
const $=id=>document.getElementById(id);
let files=defaultFiles(), tabs=['main.c'], active='main.c', db, result, pane='code', job, backend, vmAvailable=false, shellWorker, timer, command='';
const selection=compilerControls(()=>isWasm(files.get(active))?controls():invalidate());
let inspection,r2Result,dirty=false;
const vmBase=new URL('./toolchain/',document.baseURI).href;
function vmWorker(){return new Worker(new URL('./vm-worker.js',import.meta.url),{type:'module'});}
function setting(id,fallback,apply){
  const el=$(id),check=el.type==='checkbox';
  let value=String(fallback);
  try{value=localStorage.getItem('cfide.'+id)??value;}catch{}
  if(check)el.checked=value==='true';
  else el.value=[...el.options].some(o=>o.value===value)?value:String(fallback);
  el.onchange=()=>{
    try{localStorage.setItem('cfide.'+id,check?el.checked:el.value);}catch{}
    apply();
  };
  return el;
}
for(let n=9;n<=22;n++)$('font-size').append(new Option(n+' px',n));
const font=setting('font-size',matchMedia('(max-width:760px)').matches?11:12,()=>{
  term.options.fontSize=Number(font.value);
  if($('terminal').clientWidth)fit.fit();
});
const term=new Terminal({convertEol:true,fontSize:Number(font.value),theme:{background:'#101619',foreground:'#e4ecec',cursor:'#9ee3a8'}});
const fit=new FitAddon(); term.loadAddon(fit); term.open($('terminal'));
const shellInput=shellKeys(term);
scrollback(term);
new ResizeObserver(()=>{if($('terminal').clientWidth)fit.fit();}).observe($('terminal'));
function resizeShell(){shellWorker?.postMessage({resize:{cols:term.cols,rows:term.rows}});}
term.onResize(resizeShell);
// Allow color and style sequences in program output only. Keep other controls inert.
function cleanText(text,color=false) {
  return String(text).replace(/\x1b\[[0-9;]{0,48}m|[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,
    c=>color&&c.length>1?c:c==='\r'?'':'�');
}
function log(text) { term.writeln(cleanText(text)); }
// Encode once per save or snapshot, instead of copying the entire file per key.
function snapshot(){
  if(dirty&&files.has(active))files.set(active,encoder.encode(editor.state.doc.toString()));
  dirty=false;
  return files;
}
function scheduleSave(){
  if(!db)return;
  clearTimeout(timer);
  $('saved').textContent='Saving…';
  timer=setTimeout(flushSave,100);
}
async function flushSave(){
  if(!timer)return;
  clearTimeout(timer);timer=null;
  try{
    await save(db,{files:validate(snapshot()),tabs,active});
    if(!timer)$('saved').textContent='Saved locally';
  }catch(e){$('saved').textContent='Not saved: '+e.message;}
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)flushSave();});
window.addEventListener('pagehide',flushSave);
const highlight=syntaxHighlighting(HighlightStyle.define([{tag:[tags.keyword,tags.operatorKeyword],color:'#e4a6e9'},{tag:[tags.typeName,tags.standard(tags.name)],color:'#91d9d5'},{tag:[tags.number,tags.bool,tags.atom],color:'#f4c38d'},{tag:[tags.string,tags.regexp],color:'#b8e4a1'},{tag:[tags.function(tags.variableName),tags.definition(tags.variableName)],color:'#a9c8ff'},{tag:tags.comment,color:'#95a9a9',fontStyle:'italic'}]));
const theme=EditorView.theme({'&':{backgroundColor:'#171e22',color:'#e4ecec'},'.cm-gutters':{backgroundColor:'#171e22',color:'#789095'},'.cm-activeLine':{backgroundColor:'#ffffff0a'},'.cm-activeLineGutter':{backgroundColor:'#ffffff0a'},'.cm-cursor':{borderLeftColor:'#9ee3a8'},'.cm-selectionBackground':{background:'#354c4a'}},{dark:true});
const editor=new EditorView({parent:$('editor')});
const keys=new Compartment();
const vi=setting('vi',false,()=>editor.dispatch({effects:keys.reconfigure(vi.checked?vim():[])}));
Vim.defineEx('write','w',flushSave);
function button(text, fn, label){const b=document.createElement('button');b.textContent=text;b.onclick=fn;if(label)b.setAttribute('aria-label',label);return b;}
$('rename').onclick=renameFunction;
function renameFunction(){
  $('menu').hidePopover();
  const state=editor.state;
  const word=state.wordAt(state.selection.main.head);
  const from=prompt('Function to rename across C/C++, JS/TS and Python',word?state.sliceDoc(word.from,word.to):'');
  if(!from)return;
  const to=prompt('New name for '+from,from);
  if(!to||from===to)return;
  if(![from,to].every(name=>/^[A-Za-z_]\w*$/.test(name)))return alert('Use a portable identifier.');
  const project=new Map(snapshot()),summary=[];
  let changes;
  try{
    for(const [path,data] of project){
      if(!isText(path,data))continue;
      const text=path===active?state.doc.toString():decoder.decode(data);
      const edits=renameEdits(path,text,from,to);
      if(!edits.length)continue;
      const parts=[];
      let at=0;
      for(const edit of edits){
        parts.push(text.slice(at,edit.from),to);
        at=edit.to;
      }
      parts.push(text.slice(at));
      project.set(path,encoder.encode(parts.join('')));
      if(path===active)changes=edits;
      summary.push(path+' ('+edits.length+')');
    }
    validate(project);
  }catch(e){return alert(e.message);}
  if(!summary.length)return alert('No declarations or direct calls found for '+from);
  if(!confirm('Rename '+from+' → '+to+'?\nAll matching function declarations and direct calls will change, even in unrelated scopes.\n\n'+summary.join('\n')))return;
  files=project;
  if(changes)editor.dispatch({changes});
  invalidate();
  scheduleSave();
}
function selectFile(path){
  if(path!==active)open(path);
  if(document.body.dataset.view==='files')showPanel('work');
}
function renderTree(){const root=$('tree');root.replaceChildren();let folders=[];for(const path of [...files.keys()].sort()){const parts=path.split('/'),dirs=parts.slice(0,-1);let i=0;while(i<dirs.length&&dirs[i]===folders[i])i++;for(;i<dirs.length;i++){const f=document.createElement('div');f.className='folder';f.style.paddingLeft=(i*12+6)+'px';f.textContent='▾ '+dirs[i];root.append(f);}folders=dirs;const row=document.createElement('div');row.className='file-row'+(path===active?' active':'');row.style.paddingLeft=dirs.length*12+'px';row.append(button(parts.at(-1),()=>selectFile(path),path),button('×',()=>{if(confirm('Delete '+path+'?')){files.delete(path);invalidate();close(path);}},'Delete '+path));root.append(row);}}
function renderTabs(){const root=$('tabs');root.replaceChildren();for(const path of tabs){const item=document.createElement('div');item.className='tab'+(active===path?' selected':'');item.append(button(path.split('/').at(-1),()=>selectFile(path),path),button('×',()=>close(path),'Close '+path));root.append(item);}}
function open(path){
  const data=snapshot().get(path);
  if(!data)return;
  active=path;
  invalidate();
  if(!tabs.includes(path))tabs.push(path);
  const text=isText(path,data);
  $('path').textContent=path;
  $('editor').hidden=!text;
  $('binary-preview').hidden=text;
  if(text){
    editor.setState(EditorState.create({doc:decoder.decode(data),extensions:[
      keys.of(vi.checked?vim():[]),basicSetup,theme,highlight,mode(path),assistance(),
      keymap.of([{key:'F2',run:()=>{renameFunction();return true;}}]),
      EditorView.contentAttributes.of({autocorrect:'off',autocapitalize:'off'}),
      EditorView.updateListener.of(u=>{
        if(!u.docChanged)return;
        dirty=true;
        if(job||result)invalidate();
        scheduleSave();
      })
    ]}));
  }else{
    previewBinary();
    if(isWasm(data))inspectBinary(data,path);
  }
  renderTabs();renderTree();scheduleSave();
}
function close(path){
  tabs=tabs.filter(p=>p!==path);
  if(active===path){
    if(tabs.length)return open(tabs.at(-1));
    snapshot();
    active=null;
    invalidate();
    $('editor').hidden=$('binary-preview').hidden=true;
    $('path').textContent='No file open';
  }
  renderTabs();renderTree();scheduleSave();
}
function add(entries){
  if(!entries.length)return;
  files=validate(new Map([...snapshot(),...entries]));
  $('file-status').textContent='';
  open(entries[0][0]);
  showPanel('work');
}
// The picker also serves saved projects. Never replace an edited example.
const samples=defaultFiles();
for(const [path,text] of Object.entries(import.meta.glob('../examples/*',{query:'?raw',import:'default',eager:true})))
  samples.set(path.slice(3),encoder.encode(text));
const choices=[...samples.keys()].map(example).sort((a,b)=>a.label.localeCompare(b.label));
for(const title of ['Graphics','Languages','Micro languages']){
  const group=document.createElement('optgroup');
  group.label=title;
  for(const item of choices.filter(x=>x.group===title)){
    const hint=item.target.direct?' · Run':item.target.runnable?'':' · Build';
    group.append(new Option(item.label+' · '+item.name+hint,item.path));
  }
  $('examples').append(group);
}
$('examples').onchange=()=>{
  const path=$('examples').value;
  $('examples').value='';
  if(!path)return;
  try{
    const data=samples.get(path);
    let name=path;
    snapshot();
    for(let i=2;files.has(name)&&decoder.decode(files.get(name))!==decoder.decode(data);i++)
      name=path.replace(/(\.[^.]+)$/, '-'+i+'$1');
    add([[name,data]]);
    const fallback=path.endsWith('echo.c')&&!WebAssembly.Suspending&&vmAvailable&&!backend;
    const {os,arch,format}=fallback?resolveBuild({target:'native'}):example(path).target;
    const choose=(id,value)=>{$(id).value=value;$(id).onchange();};
    choose('target',os);
    choose('arch',arch);
    choose('format',format);
  }catch(error){fileError(error);}
};
function fileError(error){
  $('file-status').textContent=error.message;
  if(!shellWorker)log(error.message);
}
async function importFiles(list){
  try{
    const entries=new Map();
    let size=0;
    for(const file of list){
      if(file.size>MAX_BYTES)throw Error('File exceeds 16 MiB');
      const data=new Uint8Array(await file.arrayBuffer());
      const batch=/\.zip$/i.test(file.name)?unpack(data):[[file.webkitRelativePath||file.name,data]];
      for(const [path,bytes] of batch){
        if(entries.has(path))throw Error('Duplicate import: '+path);
        if(entries.size>=MAX_FILES||(size+=bytes.length)>MAX_BYTES)throw Error('Import exceeds project limits');
        entries.set(path,bytes);
      }
    }
    const conflicts=[...entries.keys()].filter(path=>files.has(path)).length;
    if(conflicts&&!confirm('Replace '+conflicts+' existing file(s)?'))return;
    add([...entries]);
    if(!shellWorker)log(`Imported ${entries.size} files`);
  }catch(e){fileError(e);}
}
$('url').onclick=async()=>{
  const value=prompt('HTTPS URL of a source file or ZIP');
  if(!value)return;
  $('url').disabled=true;
  $('file-status').textContent='Downloading…';
  try{
    const url=new URL(value);
    const name=decodeURIComponent(url.pathname.split('/').at(-1));
    if(url.protocol!=='https:'||!validPath(name)||name.includes('/'))throw Error('Use an HTTPS URL ending in a filename.');
    const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(30000)});
    if(!response.ok||!response.body)throw Error('Download failed (HTTP '+response.status+').');
    const reader=response.body.getReader(),chunks=[];
    let size=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.length;
      if(size>MAX_BYTES){await reader.cancel();throw Error('Download exceeds 16 MiB');}
      chunks.push(value);
    }
    $('file-status').textContent='';
    await importFiles([new File(chunks,name)]);
  }catch(e){fileError(e instanceof TypeError?Error('Check the URL and whether the server allows cross-origin downloads (CORS).'):e);}
  finally{$('url').disabled=false;}
};
function download(name,data,type='application/octet-stream'){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('import').onclick=()=>$('file-input').click();$('file-input').onchange=e=>{importFiles([...e.target.files]);e.target.value='';};$('export').onclick=()=>{$('menu').hidePopover();try{download('cfide-project.zip',pack(snapshot()),'application/zip');}catch(e){fileError(e);}};
$('new-file').onclick=()=>{const name=prompt('Project-relative path','new.c');if(name===null)return;try{if(!validPath(name)||files.has(name))throw Error('Invalid or already existing file path');add([[name,new Uint8Array()]]);}catch(e){fileError(e);}};
for(const type of ['dragenter','dragover'])$('files').addEventListener(type,e=>{e.preventDefault();$('files').classList.add('dragover');});for(const type of ['dragleave','drop'])$('files').addEventListener(type,e=>{e.preventDefault();$('files').classList.remove('dragover');if(type==='drop')importFiles([...e.dataTransfer.files]);});document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});document.addEventListener('drop',e=>{if(!$('files').contains(e.target)&&e.dataTransfer.files.length){e.preventDefault();importFiles([...e.dataTransfer.files]);}});
$('toggle-files').onclick=()=>{const hidden=document.querySelector('main').classList.toggle('files-hidden');$('toggle-files').setAttribute('aria-expanded',String(!hidden));};
function setResult(value){
  result=value;
  const canvas=$('screen');
  if(value?.frame){
    const {width,height,pixels}=value.frame;
    canvas.width=width;
    canvas.height=height;
    canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
    pane='image';
    canvas.parentElement.querySelector('nav').scrollLeft=0;
  }else if(canvas.width)canvas.width=0;
  renderAnalysis();
}
// Measure the pane itself, including when a split divider moves.
function preview(id,getBytes){
  const el=$(id),ctx=document.createElement('canvas').getContext('2d');
  let columns;
  function paint(force){
    const bytes=getBytes();
    if(!bytes||!el.clientWidth)return;
    const style=getComputedStyle(el);
    ctx.font=style.fontSize+' '+style.fontFamily;
    const width=el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
    const count=[16,8,4,2].find(n=>(11+4*n)*ctx.measureText('0').width<=width)||1;
    if(force||columns!==count)el.textContent=hex(bytes,65536,columns=count);
  }
  new ResizeObserver(()=>paint(false)).observe(el);
  return ()=>paint(true);
}
const previewBinary=preview('binary-preview',()=>files.get(active));
const previewBytes=preview('analysis',()=>pane==='bytes'&&result?.bytes);
const themeSelect=setting('theme','editor',applyTheme);
function applyTheme(){
  $('inspect').dataset.theme=themeSelect.value;
  const css=getComputedStyle($('inspect'));
  const colors={...term.options.theme};
  for(const key of ['red','green','yellow','blue','cyan','magenta']){
    colors[key]=css.getPropertyValue('--'+key).trim();
  }
  term.options.theme=colors;
}
applyTheme();
const listing=inspector(setting,showAnalysis);
const panes=[...document.querySelectorAll('[data-pane]')];
function renderAnalysis(){
  const r=result;
  $('metrics').replaceChildren();
  $('download').hidden=!r?.bytes;
  for(const b of panes){
    if(b.dataset.pane==='r2')b.hidden=!vmAvailable||!r?.bytes||!!r.text;
    if(b.dataset.pane==='image')b.hidden=!r?.frame;
    if(b.dataset.pane==='code')b.textContent=r?.wat?'WAT':r?.tool==='r2'?'ASM':'Generated';
    if(b.dataset.pane==='asm')b.hidden=!(r?.wat&&r.disassembly);
    if(b.hidden&&b.dataset.pane===pane)pane='code';
  }
  for(const b of panes)b.classList.toggle('selected',b.dataset.pane===pane);
  const displayed=listing(r,pane);
  const image=pane==='image',shell=pane==='r2';
  if(shell!==($('terminal').parentElement===$('r2-shell'))){
    $(shell?'r2-shell':'output').append($('terminal'),$('keys'));
  }
  $('r2-shell').hidden=$('return-terminal').hidden=!shell;
  $('metrics').hidden=shell;
  $('screen').hidden=$('png').hidden=!image;
  $('analysis').hidden=image||shell;
  if(shell){$('download').hidden=true;return;}
  if(image){
    $('download').hidden=true;
    $('metrics').textContent=r.frame.width+' × '+r.frame.height+' RGBA';
    return;
  }
  if(!r){$('analysis').textContent='Build a source file or select a binary.';return;}
  for(const [key,value] of [['Mode',r.mode],['Exit',r.guestRunMs==null?undefined:r.exit],['Tool',r.tool],['Build',r.buildMs==null?null:r.buildMs.toFixed(2)+' ms'],['Guest build',r.guestBuildMs==null?null:r.guestBuildMs.toFixed(2)+' ms'],['Guest run',r.guestRunMs==null?null:r.guestRunMs.toFixed(2)+' ms'],['Guest request',r.guestWallMs==null?null:r.guestWallMs.toFixed(2)+' ms'],['Run',r.runMs==null?null:r.runMs.toFixed(3)+' ms'],['Binary',r.bytes?.length+' B'],['Instructions',r.instructions],['Exports',r.functions?.length]]){if(value==null)continue;const s=document.createElement('span');s.textContent=key+' · '+value;$('metrics').append(s);}
  if(displayed)return;
  const missing=r.tool==='r2'?'r2 found no function here. Try r2 /tmp/program in the Linux shell.':
    r.text?'This target emits text. Select a binary output for r2 analysis.':'No r2 analysis for this file.';
  if(pane==='bytes')return previewBytes();
  $('analysis').textContent=pane==='pseudo'?r.pseudo||missing:
    pane==='asm'?r.disassembly:r.wat||r.disassembly||missing;
}
function showAnalysis(name){
  if(name==='r2'&&shellWorker&&result!==r2Result){
    if(!confirm('Replace the open Linux shell with r2 on this build? Shell-only changes will be lost.'))return;
    closeShell();
  }
  pane=name;
  renderAnalysis();
  if(pane==='r2'){
    if(!shellWorker){
      startShell();
      r2Result=result;
      shellWorker.postMessage({input:'r2 -N -e scr.utf8=true -c aa /tmp/program\n'});
    }
    fit.fit();
    term.focus();
  }
}
for(const b of panes)b.onclick=()=>showAnalysis(b.dataset.pane);
$('close-r2').onclick=closeShell;
$('return-terminal').onclick=()=>showAnalysis('code');
document.querySelector('#panels [data-view=output]').addEventListener('click',()=>{
  if(pane==='r2')showAnalysis('code');
});
$('png').onclick=()=>$('screen').toBlob(blob=>{if(blob)download('frame.png',blob,'image/png');});
$('download').onclick=()=>{if(result)download(result.name,result.bytes);};
let guestInput,stdin,inputLine='';
function readLine(send){
  stdin=send;
  term.focus();
}
function programInput(data){
  if(data==='\x03'){job.abort();return;}
  if(data.startsWith('\x1b'))return;
  for(const c of data.replace(/\r\n?/g,'\n')){
    if(c==='\x7f'||c==='\b'){
      if(inputLine){inputLine=Array.from(inputLine).slice(0,-1).join('');term.write('\b \b');}
    }else if(c==='\n'||(c>=' '&&inputLine.length<65535)){
      inputLine+=c;term.write(c);
    }
  }
  if(inputLine.includes('\n')||data==='\x04'){
    stdin(inputLine||null);
    stdin=null;inputLine='';
  }
}
function wasm(action,bytes,signal,preferred){return workerCall(new Worker(new URL('./wasm-worker.js',import.meta.url),{type:'module'}),{action,bytes,preferred},signal,30000,t=>term.write(cleanText(t,true)),readLine);}
async function inspectBinary(bytes,name){
  const task=inspection=new AbortController();
  try{
    const r=await wasm('inspect',bytes,task.signal);
    if(!task.signal.aborted)setResult({bytes,name,mode:'Wasm · imported',wat:r.text,functions:r.exports});
  }catch(e){if(!task.signal.aborted)log(e.message);}
  finally{if(inspection===task)inspection=null;}
}
async function discover(){
  if(import.meta.env.DEV)$('xdc').hidden=true;
  try {
    const r=await fetch(new URL('tinyemu.js',vmBase),{method:'HEAD'});
    vmAvailable=r.ok&&/javascript/.test(r.headers.get('content-type')||'');
    if(vmAvailable){
      $('backend').textContent='Browser · RISC-V Linux available';
      $('shell').disabled=false;
      if(result)renderAnalysis();
      $('target').querySelector('[value=native]').textContent='RV64 guest';
    }
  } catch {/* optional guest */}
  if(document.documentElement.hasAttribute('data-webxdc')||location.hostname!=='127.0.0.1')return;
  try{const response=await fetch('./api/session',{cache:'no-store'});if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))return;const info=await response.json();if(typeof info.token!=='string')return;backend=info;$('backend').textContent='Local compiler · '+info.version;$('target').querySelector('[value=native]').textContent='Native';}catch{/* static deployment */}}
function toBase64(bytes){let text='';for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(text);}
function fromBase64(s){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
function controls() {
  const t=selection(),data=files.get(active),wasmFile=isWasm(data);
  const canRun=wasmFile||t.runnable&&(t.os==='wasm'||(backend?backend.allowNativeRun:vmAvailable));
  let label=t.os+' · '+t.arch;
  if(t.os==='wasm')label=t.arch;
  if(t.os==='native')label=t.format!=='Executable'?t.format:vmAvailable&&!backend?'RV64 guest':'Native';
  $('configure').firstElementChild.textContent=label;
  const direct=t.direct&&!wasmFile;
  $('build').disabled=!!job||!data||direct;
  $('build').title=direct?'Direct mode runs without emitting a binary':'';
  $('run').disabled=!!job||!data||!canRun;
  $('run').title=canRun?'':t.os==='native'&&t.runnable?'Native execution requires --allow-native-run':'Cross targets are build-only';
  $('stop').disabled=!job;
  $('shell').disabled=!!job||!vmAvailable;
  const source='./'+(active||'source');
  $('invocation').textContent=wasmFile?'Imported WebAssembly':[
    'cfabric',...t.args,'-I .',...(direct?[]:['-o',t.name]),/\s/.test(source)?JSON.stringify(source):source
  ].join(' ');
}
function invalidate() {
  job?.abort();
  inspection?.abort();
  if(result)setResult(null);
  controls();
}
async function build(run=false) {
  if(job||!files.has(active))return;
  if(shellWorker){
    if(!confirm('Close the Linux shell to '+(run?'run':'build')+'? Shell-only changes will be lost. Editor files are saved separately.'))return;
    closeShell();
  }
  if(command){command='';term.write('\r\n');}
  showPanel('output');
  const path=active, data=snapshot().get(path), preset=selection();
  const target=preset.id, flags=preset.flags;
  invalidate();
  const controller=job=new AbortController();
  const {signal}=controller;
  controls();
  try {
    let r;
    if(isWasm(data))r={bytes:data,name:path,mode:'Wasm · imported'};
    else {
      validate(files);
      if(!run&&preset.direct)throw Error($('build').title);
      if(run&&$('run').title)throw Error($('run').title);
      if(preset.arch==='n64'&&!files.has('ipl3.z64'))throw Error('N64 requires ipl3.z64 in the project root');
      log($('invocation').textContent);
      if(!backend){
        if(!vmAvailable)throw Error('Compiler unavailable: prepare the browser toolchain, start npm start or import a Wasm module.');
        log('Booting isolated RISC-V Linux…');
        const worker=vmWorker();
        if(run&&preset.os==='native'){
          guestInput=worker;
          term.focus();
        }
        r=await workerCall(worker,{action:'build',base:vmBase,files,path,target,flags,run},signal,120000,t=>term.write(t));
        if(run&&preset.os==='native')log('Guest exit: '+r.exit);
      }else{
        const response=await fetch('./api/build',{method:'POST',
          headers:{'Content-Type':'application/json','X-CF-Token':backend.token},
          body:JSON.stringify({path,target,flags,run,files:[...files].map(([p,b])=>[p,toBase64(b)])}),signal});
        const info=await response.json();
        if(info.output)log(info.output);
        if(!response.ok)throw Error(info.error||'Build failed');
        if(preset.direct)return;
        const {binary,...meta}=info;
        r={...meta,bytes:fromBase64(binary)};
      }
      if(preset.direct)return;
      if(preset.text)r.text=r.disassembly=decoder.decode(r.bytes);
    }
    if(isWasm(r.bytes)){
      try{
        const analysis=await wasm('inspect',r.bytes,signal);
        r.wat=analysis.text;r.functions=analysis.exports;
      }catch(e){if(signal.aborted)throw e;log('Inspection: '+e.message);}
      if(run){
        try{
          // Preserve old function-only Python projects. Scripts run CFabric's main.
          const legacy=/\.py$/i.test(path)&&decoder.decode(data).split('\n').every(line=>/^(?:$|\s|#|def )/.test(line));
          const x=await wasm('run',r.bytes,signal,legacy?'run':undefined);
          r.runMs=x.runMs;r.frame=x.frame;term.write('\x1b[0m');log(x.text);
        }catch(e){term.write('\x1b[0m');if(signal.aborted)throw e;log('Run: '+e.message);}
      }
    }
    if(!signal.aborted){
      setResult(r);log(`${r.bytes.length} bytes · ${r.mode}`);
      if((!run||r.frame)&&document.body.dataset.view==='output')showPanel('inspect');
    }
  }catch(e){log(signal.aborted?'Stopped':e.message);}
  finally{guestInput=stdin=null;inputLine='';job=null;controls();term.write('cf> ');}
}
$('build').onclick=()=>build();
$('run').onclick=()=>build(true);
$('stop').onclick=()=>job?.abort();
$('clear').onclick=()=>{
  term.clear();
  if(!shellWorker&&!job){command='';term.write('\r\x1b[2Kcf> ');}
};
function closeShell(){
  shellWorker?.terminate();shellWorker=r2Result=null;
  if(pane==='r2')showAnalysis('code');
  $('keys').hidden=true;
  $('shell').textContent='Linux shell';
  // Leave full-screen programs and restore the cursor when closing a running shell.
  if(term.buffer.active.type==='alternate')term.write('\x1b[?1049l');
  term.write('\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[!p\x1b[?25h\r\ncf> ');controls();
}
$('shell').onclick=()=>shellWorker?closeShell():startShell();
function startShell(){
  if(job)return;
  command='';term.writeln('\r\nBooting isolated RISC-V Linux…');
  const worker=shellWorker=vmWorker();
  $('shell').textContent='Close shell';controls();
  $('keys').hidden=false;
  if($('keys').clientWidth)term.focus();
  worker.onerror=e=>{log(e.message);closeShell();};
  worker.onmessage=({data})=>{
    if(data.ready)resizeShell();
    if(data.log!==undefined)term.write(data.log);
    if(data.error){log(data.error);closeShell();}
  };
  worker.postMessage({action:'shell',base:vmBase,files:snapshot(),artifact:result?.bytes});
}
function queryR2(cmd) {
  if(!result)return log('Build an object or executable first.');
  const output=cmd==='afl'?result.afl:cmd==='pdc'||cmd==='pdco'?result.pseudo:result.tool==='r2'?result.disassembly:null;
  log(output||'No r2 output for this build. Check radare2 is installed and the target has machine code.');
}
term.onData(data=>{
  if(shellWorker){shellWorker.postMessage({input:shellInput(data)});return;}
  if(stdin)return programInput(data);
  if(guestInput){guestInput.postMessage({input:data});return;}
  if(job||data.startsWith('\x1b'))return;
  for(const char of data){
    if(char==='\r'){
      term.write('\r\n');const cmd=command.trim();command='';
      if((cmd==='build'||cmd==='run')&&files.has(active)){build(cmd==='run');return;}
      if(cmd==='ls')log([...files.keys()].sort().join('\n'));
      else if(cmd==='clear')term.clear();
      else if(/^(?:r2 )?(afl|pdf|pdco?)$/.test(cmd))queryR2(cmd.split(' ').at(-1));
      else if(cmd==='r2'&&result&&!result.text&&vmAvailable){
        showPanel('inspect');
        showAnalysis('r2');
        return;
      }
      else if(cmd==='r2'||cmd==='help'||cmd==='')log('Commands: build, run, ls, clear, help. r2: afl, pdf, pdc (last build).');
      else log('Unknown command: '+cmd);
      term.write('cf> ');
    }else if(char==='\x03'){
      command='';term.write('^C\r\ncf> ');
    }else if(char==='\u007f'){
      if(command){command=command.slice(0,-1);term.write('\b \b');}
    }else if(char>=' '&&char<='~'&&command.length<256){command+=char;term.write(char);}
  }
});
try{
  db=await database();const saved=await restore(db);
  if(saved){
    files=validate(saved.files);tabs=saved.tabs.filter(p=>files.has(p));
    active=files.has(saved.active)?saved.active:tabs.at(-1);
  }
}catch(e){db=null;log('Local storage unavailable: '+e.message);}
if(active)open(active);else{renderTree();renderTabs();$('editor').hidden=true;}
log('CF IDE · project console. Type help.');term.write('cf> ');
await discover();controls();
