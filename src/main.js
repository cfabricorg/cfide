import {EditorView, basicSetup} from 'codemirror';
import {vim,Vim} from '@replit/codemirror-vim';
import {EditorState,Compartment,StateEffect,StateField} from '@codemirror/state';
import {HighlightStyle, syntaxHighlighting} from '@codemirror/language';
import {tags} from '@lezer/highlight';
import {Decoration,keymap} from '@codemirror/view';
import {invertedEffects,isolateHistory} from '@codemirror/commands';
import {searchPanelOpen} from '@codemirror/search';
import {breakpoints} from './breakpoints.js';
import {editorSearch} from './editor-search.js';
import {workspaceMenu} from './workspace-menu.js';
import {mode,assistance} from './symbols.js';
import {localReferences,symbolAt} from './references.js';
import {showReferences} from './symbol-dialog.js';
import {lintGutter,setDiagnostics} from '@codemirror/lint';
import {lspLanguage,lspRequest,parseLsp} from './lsp.js';
import {Terminal} from '@xterm/xterm';
import {FitAddon} from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './style.css';
import {showPanel,shellKeys,scrollback} from './mobile.js';
import {MAX_BYTES, MAX_FILES, validPath, validate, unpack, pack, isText, isSource, defaultFiles, database, restore, save, encoder, decoder} from './project.js';
import {inspector} from './inspector.js';
import {dwarfLines} from './dwarf.js';
import {hex,isWasm} from './binary.js';
import {resolveBuild} from './targets.js';
import {example} from './examples.js';
import {mergeProject,sameProject,sameBytes,encodeChanges} from './sync.js';
import {compilerControls} from './controls.js';
import {workerCall} from './worker-client.js';
import {autoBuild} from './auto-build.js';
import {compilerDiagnostics} from './diagnostics.js';
const $=id=>document.getElementById(id);
// Give AppKit the header and its exclusions before a click, even when the
// pointer hasn't moved since activation. The header can wrap as presets change.
const macHost=window.webkit?.messageHandlers?.cfideHost;
if(macHost){
  document.documentElement.dataset.host='mac';
  const header=document.querySelector('header');
  const elements=[header,...header.querySelectorAll(':scope > button,.actions button,.toolbar label,#settings')];
  const layout=new ResizeObserver(()=>{
    header.style.setProperty('--menu-y',header.getBoundingClientRect().height+'px');
    const boxes=elements.flatMap(el=>[...el.getClientRects()].map(r=>[r.x,r.y,r.width,r.height]));
    macHost.postMessage(boxes);
  });
  for(const el of elements)layout.observe(el);
}
const markers=new Map();
let files=defaultFiles(), tabs=['main.c'], active='main.c', db, result, pane='code', job, backend, vmAvailable=false, shellWorker, timer, command='';
const selection=compilerControls(()=>isWasm(files.get(active))?controls():invalidate());
let inspection,r2Result,dirty=false,lspTask,lspTimer,entry='main.c',revision=0,resultRevision=-1,ready=false,buildError='',manualRun=false;
let liveWorker,liveController,liveUnavailable=false,liveRam, wasmRunner, buildMarks=[],lspMarks=[];
let shellBase,shellSyncReady=false,shellSyncPending,syncCounter=0,syncBusy=false;
const vmBase=new URL('./toolchain/',document.baseURI).href;
function vmWorker(){const w=new Worker(new URL('./vm-worker.js',import.meta.url),{type:'module'});const post=w.postMessage.bind(w);w.postMessage=(data,...args)=>post({...data,ram:Number(ram.value)},...args);return w;}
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
const ram=setting('vm-ram',384,()=>{if(!live.running&&!job)stopLiveGuest();});
const delay=setting('build-delay',2000,()=>live.wake());
const accent=setting('accent','blue',()=>document.documentElement.dataset.accent=accent.value);
document.documentElement.dataset.accent=accent.value;
let fontOffset=0;
const font=setting('font-size',matchMedia('(max-width:760px)').matches?11:12,applyTerminalFont);
function applyTerminalFont(){
  term.options.fontSize=programTerm.options.fontSize=Math.max(9,Number(font.value)+fontOffset);
  fitTerminal();fitProgram();
}
const term=new Terminal({convertEol:true,fontSize:Number(font.value),theme:{background:'#101619',foreground:'#e4ecec',cursor:'#9ee3a8'}});
const fit=new FitAddon(); term.loadAddon(fit); term.open($('terminal'));
const programTerm=new Terminal({convertEol:true,fontSize:Number(font.value),theme:term.options.theme});
const programFit=new FitAddon();programTerm.loadAddon(programFit);programTerm.open($('program-output'));
scrollback(programTerm);
const fitProgram=fitPane(programTerm,programFit,$('program-output'));
let consoleView='terminal';
function showConsole(view){
  consoleView=view;
  for(const button of document.querySelectorAll('[data-console]'))button.classList.toggle('selected',button.dataset.console===view);
  $('run-summary').hidden=!$('run-summary').textContent||!['program','image'].includes(view);
  $('program-output').hidden=view!=='program';$('screen').hidden=$('png').hidden=view!=='image';$('clear').hidden=view==='image';$('build-output').hidden=view!=='build';
  $('build-diagnostics').hidden=view!=='build'||!$('build-diagnostics').childElementCount;
  if($('terminal').parentElement===$('output')){
    $('terminal').hidden=view!=='terminal';
    $('keys').hidden=!shellWorker||view!=='terminal';
  }
  $('shell').hidden=view!=='terminal';
  $('sync-shell').hidden=view!=='terminal'||!shellWorker;
  $('program-eof').hidden=view!=='program'||(!stdin&&!guestInput);
  $('return-terminal').hidden=view!=='terminal'||pane!=='r2';
  if(view==='program')fitProgram();
  if(view==='terminal')fitTerminal();
}
for(const button of document.querySelectorAll('[data-console]'))button.onclick=()=>showConsole(button.dataset.console);
function showBuildDiagnostics(diagnostics,project){
  const list=$('build-diagnostics');list.replaceChildren();
  for(const d of diagnostics){
    const where=d.path+':'+d.line+(d.column===null?'':':'+d.column);
    list.append(button(where+' — '+d.message,()=>{
      const current=snapshot().get(d.path);
      if(!current||current!==project.get(d.path)){list.replaceChildren();list.hidden=true;return;}
      selectFile(d.path);showPanel('work');
      const doc=editor.state.doc;
      if(d.line<1||d.line>doc.lines)return;
      const line=doc.line(d.line);
      if(d.column!==null&&d.column>line.length+1)return;
      const anchor=d.column===null?line.from:line.from+d.column-1;
      editor.dispatch({selection:{anchor,head:d.column===null?line.to:anchor},scrollIntoView:true});editor.focus();
    }));
  }
  list.hidden=consoleView!=='build'||!list.childElementCount;
}
function guestDiagnostics(output,project){
  const root=output.match(/(?:^|\n)CFIDE workspace: (\/tmp\/cfide-[A-Za-z0-9]{6})\s*(?:\n|$)/)?.[1];
  return compilerDiagnostics(output,project,root);
}
function buildLog(text){
  const el=$('build-output');el.textContent=(el.textContent+cleanText(text)).slice(-1024*1024);el.scrollTop=el.scrollHeight;
}
function programLog(text){programTerm.write(cleanText(text,true));}
function programLine(text){programTerm.writeln(cleanText(text));}
function exitLine(code){programLine('\r\n'+(typeof code==='number'?'Exit code: ':'Terminated: ')+code);}
function runSummary(context,stats={}){
  const values=[],time=(name,ms)=>{if(Number.isFinite(ms))values.push(name+' '+ms.toFixed(2)+' ms');};
  if(context.cached)values.push('Build cached');
  else time('Build',stats.buildMs??stats.guestBuildMs);
  time('Run',stats.runMs??stats.guestRunMs);
  time('Total',performance.now()-context.at);
  $('run-summary').textContent=values.join(' · ');
  $('run-summary').hidden=!['program','image'].includes(consoleView);
}

const shellInput=shellKeys(term);
scrollback(term);
const fitTerminal=fitPane(term,fit,$('terminal'));
// Fit both retained consoles, anchoring history after xterm updates the
// scrollbar geometry. Never scroll the live prompt or the alternate screen.
function fitPane(terminal,addon,element){
  let marker,frame;
  const refit=()=>{
    if(!element.clientWidth||!element.clientHeight)return;
    const dims=addon.proposeDimensions();
    if(!dims||(dims.cols===terminal.cols&&dims.rows===terminal.rows))return;
    const buffer=terminal.buffer.active;
    if(!marker&&buffer.type==='normal'&&buffer.viewportY<buffer.baseY)
      marker=terminal.registerMarker(buffer.viewportY-buffer.baseY-buffer.cursorY);
    addon.fit();
    if(marker){
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        frame=requestAnimationFrame(()=>{
          if(!marker.isDisposed&&terminal.buffer.active.type==='normal'){
            terminal.scrollToBottom();
            terminal.scrollToLine(marker.line);
          }
          marker.dispose();marker=null;
        });
      });
    }
  };
  new ResizeObserver(refit).observe(element);
  return refit;
}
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
    await save(db,{files:validate(snapshot()),tabs,active,markers});
    if(!timer)$('saved').textContent='Saved locally';
  }catch(e){$('saved').textContent='Not saved: '+e.message;}
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)flushSave();});
window.addEventListener('pagehide',flushSave);
const originalHighlight=syntaxHighlighting(HighlightStyle.define([{tag:[tags.keyword,tags.operatorKeyword],color:'#e4a6e9'},{tag:[tags.typeName,tags.standard(tags.name)],color:'#91d9d5'},{tag:[tags.number,tags.bool,tags.atom],color:'#f4c38d'},{tag:[tags.string,tags.regexp],color:'#b8e4a1'},{tag:[tags.function(tags.variableName),tags.definition(tags.variableName)],color:'#a9c8ff'},{tag:tags.comment,color:'#95a9a9',fontStyle:'italic'}]));
const theme=EditorView.theme({'&':{backgroundColor:'#171e22',color:'#e4ecec'},'.cm-gutters':{backgroundColor:'#171e22',color:'#789095'},'.cm-activeLine':{backgroundColor:'#ffffff0a'},'.cm-activeLineGutter':{backgroundColor:'#ffffff0a'},'.cm-cursor':{borderLeftColor:'#9ee3a8'},'.cm-selectionBackground':{background:'#354c4a'}},{dark:true});
const editor=new EditorView({parent:$('editor')});
const sourceLine=StateEffect.define();
const sourceHighlight=StateField.define({
  create:()=>Decoration.none,
  update(value,tr){
    if(tr.docChanged||tr.selection)return Decoration.none;
    for(const effect of tr.effects)if(effect.is(sourceLine)){
      return effect.value==null?Decoration.none:Decoration.set([Decoration.line({class:'cm-source-line'}).range(effect.value)]);
    }
    return value;
  },
  provide:field=>EditorView.decorations.from(field)
});
function clearSource(){
  if(editor.state.field(sourceHighlight,false)?.size)editor.dispatch({effects:sourceLine.of(null)});
}
function showSource(location){
  if(!location||resultRevision!==revision)return clearSource();
  const {path,line}=location;
  if(path!==active){
    const data=files.get(path);
    if(!data||!isText(path,data))return clearSource();
    open(path,false,true);
  }
  if(line<1||line>editor.state.doc.lines)return clearSource();
  if(!$('work').getClientRects().length)showPanel('work');
  const from=editor.state.doc.line(line).from;
  editor.dispatch({effects:[sourceLine.of(from),EditorView.scrollIntoView(from,{y:'center'})]});
}
const editorColors=new Compartment();
const editorTheme=setting('editor-theme','one',()=>editor.dispatch({effects:editorColors.reconfigure(editorStyle())}));
function editorStyle(){
  if(editorTheme.value==='editor')return [theme,originalHighlight];
  const gb=editorTheme.value==='gb',bg=gb?'#203c2e':'#282c34',fg=gb?'#e0f8cf':'#abb2bf';
  return [EditorView.theme({'&':{backgroundColor:bg,color:fg},'.cm-gutters':{backgroundColor:bg,color:gb?'#86c06c':'#828997'},'.cm-cursor':{borderLeftColor:fg}},{dark:true}),
    syntaxHighlighting(HighlightStyle.define([{tag:tags.keyword,color:gb?'#86c06c':'#c678dd'},{tag:tags.typeName,color:gb?'#a0c090':'#e5c07b'},{tag:tags.number,color:gb?fg:'#d19a66'},{tag:tags.string,color:gb?'#a0c090':'#98c379'},{tag:tags.comment,color:gb?'#86c06c':'#7f848e'},{tag:tags.function(tags.variableName),color:gb?fg:'#61afef'}]))];
}
function markEditor(){
  if(!active||$('editor').hidden)return;
  const doc=editor.state.doc;
  const marks=buildMarks.filter(d=>d.path===active).flatMap(d=>{
    if(d.line<1||d.line>doc.lines)return [];
    const line=doc.line(d.line),from=d.column===null?line.from:line.from+d.column-1;
    if(from>line.to)return [];
    return [{from,to:d.column===null?line.to:Math.min(line.to,from+1),severity:/^warning/i.test(d.message)?'warning':'error',message:d.message,source:'CFabric'}];
  });
  editor.dispatch(setDiagnostics(editor.state,[...marks,...lspMarks]));
}
const keys=new Compartment();
const viKeys=vim({status:true});
// Vim reads the previous jump for '' and double backtick, but ignores m'.
Vim.defineAction('markJump',cm=>{
  const cursor=cm.getCursor();
  Vim.getVimGlobalState_().jumpList.add(cm,cursor,cursor);
});
Vim.mapCommand("m'",'action','markJump',{}, {context:'normal'});
const vi=setting('vi',false,()=>editor.dispatch({effects:keys.reconfigure(vi.checked?viKeys:[])}));
const auto=setting('auto-build',true,()=>{
  if(auto.checked){liveUnavailable=false;if(resultRevision!==revision||buildError)live.request();}
  else{live.cancel();if(!job||automaticRun)stopLiveGuest();if(automaticRun)job?.abort();}
  controls();
});
let automaticRun=false;
const autorun=setting('auto-run',false,()=>{if(!autorun.checked){if(automaticRun)job?.abort();}else if(auto.checked)live.request();});
Vim.defineEx('write','w',flushSave);
function button(text, fn, label){const b=document.createElement('button');b.textContent=text;b.onclick=fn;if(label)b.setAttribute('aria-label',label);return b;}
function stopLsp(){
  clearTimeout(lspTimer);lspTimer=null;
  const task=lspTask;
  task?.abort();lspTask=null;
  if(task&&!backend)live.wake();
}
function lspOffset(doc,pos){
  if(!pos||!Number.isInteger(pos.line)||pos.line<0||pos.line>=doc.lines)return null;
  const line=doc.line(pos.line+1);
  if(!Number.isInteger(pos.character)||pos.character<0)return null;
  return pos.character<=line.length?line.from+pos.character:null;
}
function navigateLsp(location){
  if(!files.has(location.path))return;
  selectFile(location.path);showPanel('work');
  const doc=editor.state.doc,from=lspOffset(doc,location.range.start),to=lspOffset(doc,location.range.end);
  if(from!==null&&to!==null&&to>=from){editor.dispatch({selection:{anchor:from,head:to},scrollIntoView:true});editor.focus();}
}
function scheduleLsp(){
  stopLsp();
  $('lsp-results').hidden=true;
  $('lsp-check').disabled=!!job||(!backend&&!vmAvailable)||!lspLanguage(active||'');
  $('lsp-status').textContent='';
  if(!lspLanguage(active||'')||!backend||job)return;
  lspTimer=setTimeout(()=>{lspTimer=null;analyzeLsp();},700);
}
// Keep edits to included files in the same undo event as the active document.
const relatedFiles=StateEffect.define();
const relatedHistory=invertedEffects.of(tr=>tr.effects.filter(e=>e.is(relatedFiles)).map(e=>
  relatedFiles.of(e.value.map(({file,before,after})=>({file,before:after,after:before})))));
async function analyzeLsp(method,offset=editor.state.selection.main.head,newName){
  const canAnalyze=lspLanguage(active||'')&&(backend||vmAvailable);
  if(job||!active||(!method&&!canAnalyze))return;
  stopLsp();
  const task=lspTask=new AbortController(),{signal}=task,path=active,state=editor.state;
  if(canAnalyze&&!backend){
    if(live.running)live.request();
    stopLiveGuest();live.wake();
  }
  const analyzedRevision=revision,symbol=method&&symbolAt(state,offset);
  const at=symbol?.from??offset,line=state.doc.lineAt(at);
  const position=method?{line:line.number-1,character:at-line.from}:undefined;
  const current=()=>path===active&&revision===analyzedRevision&&editor.state.doc===state.doc;
  $('lsp-status').textContent='CFLSP…';$('lsp-results').hidden=true;$('lsp-check').disabled=true;
  try{
    if(method==='rename'&&!symbol)throw Error('Place the cursor on an identifier');
    const project=snapshot();let info,local;
    if(canAnalyze&&backend){
      const response=await fetch('./api/lsp',{method:'POST',headers:{'Content-Type':'application/json','X-CF-Token':backend.token},
        body:JSON.stringify({path,position,files:[...project].map(([p,b])=>[p,toBase64(b)])}),signal});
      info=await response.json();if(!response.ok)throw Error(info.error||'CFLSP failed');
    }else if(canAnalyze){
      const root='file:///project',{uri,bytes}=lspRequest(root,path,state.doc.toString(),position);
      const result=await workerCall(vmWorker(),{action:'lsp',base:vmBase,files:project,rpc:bytes},signal,90000);
      info=parseLsp(result.bytes,uri,root);
    }
    if(signal.aborted||!current())return;
    if(method&&symbol&&!(method==='definition'?info?.definitions:info?.references)?.length)
      local=localReferences(state,path,symbol);
    if(!info&&!local)throw Error('No resolved symbol here');
    info={...info,...local};
    const diagnostics=(info.diagnostics||[]).flatMap(d=>{
      const from=lspOffset(state.doc,d.range?.start),to=lspOffset(state.doc,d.range?.end);
      return from===null||to===null||to<from?[]:[{from,to,severity:d.severity===1?'error':d.severity===2?'warning':'info',message:String(d.message),source:'CFLSP'}];
    });
    lspMarks=diagnostics;markEditor();
    $('lsp-status').textContent=info.diagnostics===null?'CFLSP: no diagnostics reported':`CFLSP: ${diagnostics.length} diagnostic${diagnostics.length===1?'':'s'}`;
    const locations=(method==='references'||method==='rename'?info.references:method==='definition'?info.definitions:info.symbols.map(s=>({path,range:s.selectionRange||s.range,name:s.name})))
      .filter(x=>files.has(x.path)&&x.range);
    if(method==='definition'&&locations.length===1){navigateLsp(locations[0]);return;}
    if(method&&!locations.length){$('lsp-status').textContent='CFLSP: no resolved '+(method==='definition'?'definition':'references');return;}
    if((method==='references'||method==='rename')&&symbol){
      $('lsp-status').textContent=local?'Current file':'CFLSP';
      showReferences({rename:method==='rename',files:project,path,doc:state.doc,symbol,info,local,current,navigate:navigateLsp,newName,
        apply:({changes,others})=>editor.dispatch({changes,effects:relatedFiles.of(others),annotations:isolateHistory.of('full')})});
      return;
    }
    const list=$('lsp-results');list.replaceChildren(new Option(method==='references'?'References…':method==='definition'?'Definitions…':'Outline…',''));
    locations.forEach((location,i)=>list.append(new Option(location.name||`${location.path}:${location.range.start.line+1}`,String(i))));
    list.hidden=!locations.length;
    list.onchange=()=>{if(list.value!=='')navigateLsp(locations[Number(list.value)]);list.value='';};
  }catch(error){if(!signal.aborted)$('lsp-status').textContent='CFLSP: '+error.message;}
  finally{if(lspTask===task){lspTask=null;$('lsp-check').disabled=!!job||!canAnalyze;live.wake();}}
}
$('lsp-check').onclick=()=>analyzeLsp();
const find=editorSearch(editor,snapshot,navigateLsp,analyzeLsp);
function selectFile(path){
  if(path!==active)open(path);
  if(document.body.dataset.view==='files'||document.querySelector('main').dataset.maximized==='files')showPanel('work');
}
function renderTree(){const root=$('tree');root.replaceChildren();let folders=[];for(const path of [...files.keys()].sort()){const parts=path.split('/'),dirs=parts.slice(0,-1);let i=0;while(i<dirs.length&&dirs[i]===folders[i])i++;for(;i<dirs.length;i++){const f=document.createElement('div');f.className='folder';f.style.paddingLeft=(i*12+6)+'px';f.textContent='▾ '+dirs[i];root.append(f);}folders=dirs;const row=document.createElement('div');row.className='file-row'+(path===active?' active':'');row.style.paddingLeft=dirs.length*12+'px';row.append(button(parts.at(-1),()=>selectFile(path),path),button('×',()=>{if(confirm('Delete '+path+'?')){files.delete(path);markers.delete(path);invalidate();close(path);}},'Delete '+path));root.append(row);}}
function renderTabs(){const root=$('tabs');root.replaceChildren();for(const path of tabs){const item=document.createElement('div');item.className='tab'+(active===path?' selected':'');item.append(button(path.split('/').at(-1),()=>selectFile(path),path),button('×',()=>close(path),'Close '+path));root.append(item);}}
function open(path,changed=false,keepEntry=false){
  const before=buildPath();
  const data=snapshot().get(path);
  if(!data)return;
  active=path;
  lspMarks=[];stopLsp();
  if(!keepEntry&&isSource(path)&&!/\.(h|ads)$/i.test(path))entry=path;
  if(changed||before!==buildPath()||isWasm(data))invalidate();
  if(!tabs.includes(path))tabs.push(path);
  const text=isText(path,data);
  $('find-actions').hidden=true;
  $('path').textContent=path;
  $('editor').hidden=!text;
  $('binary-preview').hidden=text;
  if(text){
    editor.setState(EditorState.create({doc:decoder.decode(data),extensions:[
      keys.of(vi.checked?viKeys:[]),breakpoints(path,markers,scheduleSave),basicSetup,sourceHighlight,editorColors.of(editorStyle()),mode(path),assistance(),lintGutter(),
      relatedHistory,keymap.of([{key:'F12',run:()=>{analyzeLsp('definition');return true;}},{key:'Shift-F12',run:()=>{analyzeLsp('references');return true;}},
        {key:'F2',run:()=>{analyzeLsp('rename');return true;}}]),
      EditorView.contentAttributes.of({autocorrect:'off',autocapitalize:'off'}),
      EditorView.updateListener.of(u=>{
        if(searchPanelOpen(u.startState)!==searchPanelOpen(u.state)){
          $('find-actions').hidden=!searchPanelOpen(u.state);
          $('find-analyze').disabled=!lspLanguage(path)||(!backend&&!vmAvailable)||!!job;
        }
        if(!u.docChanged){
          if(u.selectionSet)followCursor();
          return;
        }
        for(const tr of u.transactions)for(const e of tr.effects)if(e.is(relatedFiles)){
          for(const {file,before,after} of e.value)if(files.get(file)===before)files.set(file,after);
        }
        dirty=true;
        invalidate();
        scheduleSave();
        scheduleLsp();
      })
    ]}));
    markEditor();
    if(!keepEntry)followCursor();
  }else{
    previewBinary();
    setResult({bytes:data,name:path,mode:'Imported binary'});
    if(isWasm(data))inspectBinary(data,path);
  }
  renderTabs();renderTree();scheduleSave();controls();scheduleLsp();
}
window.addEventListener('cfide-close-file',()=>{
  if(active&&!document.querySelector('dialog[open]'))close(active);
});
function close(path){
  tabs=tabs.filter(p=>p!==path);
  if(active===path){
    if(tabs.length)return open(tabs.at(-1));
    snapshot();
    active=null;
    stopLsp();scheduleLsp();
    invalidate();
    $('editor').hidden=$('binary-preview').hidden=$('find-actions').hidden=true;
    $('path').textContent='No file open';
  }
  renderTabs();renderTree();scheduleSave();
}
function add(entries){
  if(!entries.length)return;
  files=validate(new Map([...snapshot(),...entries]));
  for(const [path] of entries)markers.delete(path);
  $('file-status').textContent='';
  open(entries[0][0],true);
  showPanel('work');
}
// The picker also serves saved projects. Never replace an edited example.
const samples=defaultFiles();
for(const [path,text] of Object.entries(import.meta.glob('../examples/*',{query:'?raw',import:'default',eager:true})))
  samples.set(path.slice(3),encoder.encode(text));
const companions=new Map(Object.entries(import.meta.glob('../examples/stdio/*',{query:'?raw',import:'default',eager:true})).map(([path,text])=>[path.slice(3),encoder.encode(text)]));
const choices=[...samples.keys()].map(example).sort((a,b)=>a.label.localeCompare(b.label));
const featured=new Set(['main.c','examples/sum.ts','examples/sum.py','examples/mandelbrot.c']);
const gallery=$('example-gallery'), search=$('example-search');
const previews={
  'mandelbrot.c':new URL('./previews/mandelbrot.png',import.meta.url).href,
  'sunset.c':new URL('./previews/sunset.png',import.meta.url).href,
  'sierpinski.c':new URL('./previews/sierpinski.png',import.meta.url).href
};
const descriptions={
  'main.c':'Sum integers from 1 to 100', 'sum.ts':'Sum integers in a loop', 'sum.py':'Sum integers with a function',
  'mandelbrot.c':'Explore a colorful fractal', 'sunset.c':'Draw a procedural landscape',
  'sierpinski.c':'Print a fractal using ANSI colors'
};
for(const title of ['Featured','Interactive','Graphics','Languages','Micro languages']){
  const section=document.createElement('section'), heading=document.createElement('h3'), grid=document.createElement('div');
  heading.textContent=title;grid.className='example-grid';section.append(heading,grid);
  for(const item of choices.filter(x=>title==='Featured'?featured.has(x.path):!featured.has(x.path)&&x.group===title)){
    const card=document.createElement('button'), preview=document.createElement(previews[item.name]?'img':'pre');
    card.className='example-card';card.dataset.example=item.path;
    if(previews[item.name]){preview.src=previews[item.name];preview.alt='';preview.loading='lazy';}
    else preview.textContent=decoder.decode(samples.get(item.path)).trim().split('\n').slice(0,5).join('\n');
    const name=document.createElement('strong'),meta=document.createElement('span');
    name.textContent=item.name;
    const hint=item.target.direct||item.target.runnable?'Run':'Build';
    meta.textContent=item.label+' · '+hint;
    card.append(preview,name,meta);
    const description=descriptions[item.name]||(item.interactive?'Read input from the terminal':'');
    if(description){const detail=document.createElement('span');detail.textContent=description;card.append(detail);}
    card.dataset.search=[item.label,item.name,description,title].join(' ').toLowerCase();
    card.setAttribute('aria-label',item.label+' · '+item.name);
    card.onclick=()=>{gallery.close();loadExample(item.path);};
    grid.append(card);
  }
  $('example-cards').append(section);
}
function filterExamples(){
  const query=search.value.trim().toLowerCase();
  let any=false;
  for(const section of $('example-cards').children){
    let visible=false;
    for(const card of section.querySelectorAll('.example-card')){
      card.hidden=!card.dataset.search.includes(query);
      visible||=!card.hidden;
    }
    section.hidden=!visible;any||=visible;
  }
  $('no-examples').hidden=any;
}
search.oninput=filterExamples;
$('examples').onclick=()=>{search.value='';filterExamples();gallery.showModal();gallery.scrollTop=0;};
$('close-gallery').onclick=()=>gallery.close();
function loadExample(path){
  if(!samples.has(path))return;
  try{
    let data=samples.get(path);
    const entries=[];
    let name=path;
    snapshot();
    for(let i=2;files.has(name)&&decoder.decode(files.get(name))!==decoder.decode(data);i++)
      name=path.replace(/(\.[^.]+)$/, '-'+i+'$1');
    if(path==='examples/stdin.ts'){
      const spec='examples/stdio/Stdio.ts',bytes=companions.get(spec);
      let dependency=spec;
      for(let i=2;files.has(dependency)&&decoder.decode(files.get(dependency))!==decoder.decode(bytes);i++)
        dependency=spec.replace(/\.ts$/, '-'+i+'.ts');
      if(dependency!==spec)data=encoder.encode(decoder.decode(data).replace('./stdio/Stdio.js','./'+dependency.slice('examples/'.length).replace(/\.ts$/,'.js')));
      entries.push([dependency,bytes]);
    }
    add([[name,data],...entries]);
    const item=example(path);
    const fallback=item.nativeFallback&&!WebAssembly.Suspending&&vmAvailable&&!backend;
    const {os,arch,format}=fallback?resolveBuild({target:'native'}):item.target;
    const choose=(id,value)=>{$(id).value=value;$(id).onchange();};
    choose('target',os);
    choose('arch',arch);
    choose('format',format);
    history.replaceState(null,'','#example='+encodeURIComponent(path));
  }catch(error){fileError(error);}
}
function openSharedExample(){
  const path=new URLSearchParams(location.hash.slice(1)).get('example');
  if(path)loadExample(path);
}
window.addEventListener('hashchange',openSharedExample);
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
const urlDialog=$('url-dialog');
$('url').onclick=()=>{gallery.close();$('url-input').value='';urlDialog.showModal();$('url-input').focus();};
$('cancel-url').onclick=()=>urlDialog.close();
$('url-form').onsubmit=async event=>{
  event.preventDefault();
  const value=$('url-input').value;
  urlDialog.close();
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
$('file-input').onchange=e=>{if(gallery.open)gallery.close();importFiles([...e.target.files]);e.target.value='';};$('export').onclick=()=>{$('menu').hidePopover();try{download('cfide-project.zip',pack(snapshot()),'application/zip');}catch(e){fileError(e);}};
const newFileDialog=$('new-file-dialog'),newFilePath=$('new-file-path'),newFileError=$('new-file-error');
$('new-file').onclick=()=>{
  gallery.close();newFilePath.value='new.c';newFileError.hidden=true;
  newFileDialog.showModal();newFilePath.focus();newFilePath.select();
};
$('cancel-new-file').onclick=()=>newFileDialog.close();
newFilePath.oninput=()=>{newFileError.hidden=true;};
$('new-file-form').onsubmit=event=>{
  event.preventDefault();
  const name=newFilePath.value;
  try{
    if(!validPath(name)||files.has(name))throw Error('Invalid or already existing file path');
    add([[name,new Uint8Array()]]);newFileDialog.close();
  }catch(error){newFileError.textContent=error.message;newFileError.hidden=false;}
};
for(const type of ['dragenter','dragover'])$('files').addEventListener(type,e=>{e.preventDefault();$('files').classList.add('dragover');});for(const type of ['dragleave','drop'])$('files').addEventListener(type,e=>{e.preventDefault();$('files').classList.remove('dragover');if(type==='drop')importFiles([...e.dataTransfer.files]);});document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});document.addEventListener('drop',e=>{if(!$('files').contains(e.target)&&e.dataTransfer.files.length){e.preventDefault();importFiles([...e.dataTransfer.files]);}});
// Wasm runs and WAT use the compiler output directly. Only pay for guest
// disassembly when a view or terminal command actually needs it.
let analyzing;
async function analyzeWasm(r){
  if(!r.r2Target)return;
  if(analyzing?.bytes===r.bytes)return analyzing.done;
  analyzing?.controller.abort();
  const controller=new AbortController();
  const task=analyzing={bytes:r.bytes,controller};
  task.done=workerCall(vmWorker(),{action:'inspect',base:vmBase,target:r.r2Target,
    files:new Map(),artifact:r.bytes},controller.signal,120000)
    .then(({analysis})=>analysis,e=>({analysisError:e.message}))
    .then(analysis=>{
      if(analyzing!==task)return;
      analyzing=null;
      if(result?.bytes!==r.bytes)return;
      // A cached Run can replace the result while keeping the same bytes.
      result={...result,...analysis,r2Target:null};
      renderAnalysis();
    });
  return task.done;
}
function setResult(value){
  clearSource();
  if(analyzing&&analyzing.bytes!==value?.bytes){
    analyzing.controller.abort();analyzing=null;
  }
  result=value;
  if(value)resultRevision=revision;
  updateBuildStatus();
  const canvas=$('screen');
  if(value?.frame){
    const {width,height,pixels}=value.frame;
    canvas.width=width;
    canvas.height=height;
    canvas.getContext('2d').putImageData(new ImageData(pixels,width,height),0,0);
    document.querySelector('[data-console=image]').hidden=false;
    if(!automaticRun||!shellWorker||consoleView!=='terminal')showConsole('image');
  }
  renderAnalysis();
  followCursor();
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
    const count=[16,8,4,2].find(n=>(13+4*n)*ctx.measureText('0').width<=width)||1;
    if(force||columns!==count)el.textContent=hex(bytes,65536,columns=count);
  }
  new ResizeObserver(()=>paint(false)).observe(el);
  return ()=>paint(true);
}
const previewBinary=preview('binary-preview',()=>files.get(active));
if(macHost)window.addEventListener('cfide-font-size',({detail:step})=>{
  fontOffset=step?Math.max(-3,Math.min(16,fontOffset+step)):0;
  document.documentElement.style.setProperty('--font-offset',fontOffset+'px');
  editor.requestMeasure();
  applyTerminalFont();
  if(!$('binary-preview').hidden)previewBinary();
  if($('analysis').classList.contains('hex-view'))renderAnalysis();
});
const themeSelect=setting('theme','onedark',applyTheme);
function applyTheme(){
  $('inspect').dataset.theme=themeSelect.value;
  const css=getComputedStyle($('inspect'));
  const colors={...term.options.theme,background:themeSelect.value==='editor'?'#101619':css.getPropertyValue('--paper').trim()};
  for(const key of ['red','green','yellow','blue','cyan','magenta']){
    colors[key]=css.getPropertyValue('--'+key).trim();
  }
  term.options.theme=programTerm.options.theme=colors;
}
applyTheme();
const listing=inspector(setting,showAnalysis,showSource);
function followCursor(){
  if(result?.sources&&resultRevision===revision&&!$('editor').hidden)
    listing.follow(active,editor.state.doc.lineAt(editor.state.selection.main.head).number);
}
const panes=[...document.querySelectorAll('[data-pane]')];
function renderAnalysis(){
  const r=result;
  $('metrics').replaceChildren();
  $('download').hidden=!r?.bytes;
  for(const b of panes){
    if(b.dataset.pane==='r2')b.hidden=!vmAvailable||!r?.bytes||!!r.text;
    if(b.dataset.pane==='code')b.textContent=r?.wat?'WAT':r?.tool==='r2'?'ASM':'Generated';
    if(b.dataset.pane==='asm')b.hidden=!(r?.wat&&(r.disassembly||r.r2Target||r.analysisError));
    if(b.hidden&&b.dataset.pane===pane)pane='code';
  }
  for(const b of panes)b.classList.toggle('selected',b.dataset.pane===pane);
  if(r?.r2Target&&(['asm','pseudo','bytes'].includes(pane)||(!r.wat&&pane==='code')))analyzeWasm(r);
  const displayed=listing.render(r,pane);
  const details=pane==='details',shell=pane==='r2';
  if(shell!==($('terminal').parentElement===$('r2-shell'))){
    $(shell?'r2-shell':'output').append($('terminal'),$('keys'));
  }
  $('r2-shell').hidden=!shell;
  $('terminal').hidden=!shell&&consoleView!=='terminal';
  $('keys').hidden=!shellWorker||(!shell&&consoleView!=='terminal');
  $('return-terminal').hidden=!shell||consoleView!=='terminal';
  $('build-details').hidden=!details;
  $('analysis').hidden=details||shell;
  if(shell)$('download').hidden=true;
  if(!r){$('analysis').textContent='Build a source file or select a binary.';return;}
  for(const [key,value] of [['Mode',r.mode],['Exit',r.guestRunMs==null?undefined:r.exit],['Tool',r.tool],['Compiler',r.buildMs==null?null:r.buildMs.toFixed(2)+' ms'],['Guest build',r.guestBuildMs==null?null:r.guestBuildMs.toFixed(2)+' ms'],['Guest run',r.guestRunMs==null?null:r.guestRunMs.toFixed(2)+' ms'],['Guest request',r.guestWallMs==null?null:r.guestWallMs.toFixed(2)+' ms'],['Queued',r.queuedMs==null?null:r.queuedMs.toFixed(0)+' ms'],['Wall',r.wallMs==null?null:r.wallMs.toFixed(2)+' ms'],['Setup',r.setupMs==null?null:r.setupMs.toFixed(2)+' ms'],['Run',r.runMs==null?null:r.runMs.toFixed(3)+' ms'],['Binary',r.bytes?.length+' B'],['Instructions',r.instructions],['Exports',r.functions?.length]]){if(value==null)continue;const s=document.createElement('span');s.textContent=key+' · '+value;$('metrics').append(s);}
  if(displayed||details||shell)return;
  if((r.r2Target||r.analysisError)&&(pane!=='code'||!r.wat)){
    $('analysis').textContent=r.analysisError||'Analyzing Wasm with radare2…';return;
  }
  const missing=r.tool==='r2'?'r2 found no function here. Try r2 /tmp/program in the Linux shell.':
    r.text?'This target emits text. Select a binary output for r2 analysis.':'No r2 analysis for this file.';
  $('analysis').textContent=pane==='pseudo'?r.pseudo||missing:
    pane==='asm'?r.disassembly:r.wat||r.disassembly||missing;
}
function showAnalysis(name){
  if(name==='r2'&&shellWorker&&result?.bytes!==r2Result?.bytes){
    alert('A Linux session is open. Close it explicitly before opening a new artifact in r2. Its files and current program are preserved.');
    return;
  }
  pane=name;
  renderAnalysis();
  if(pane==='r2'){
    if(!shellWorker){
      startShell();
      r2Result=result;
      shellWorker.postMessage({input:'r2 -N -e scr.utf8=true -e scr.color=3 -c ' + JSON.stringify((['onedark','gb','gentoo','dracula'].includes(themeSelect.value)?'eco '+themeSelect.value+';':'')+'aa') + ' /tmp/program\n'});
    }
    fitTerminal();
    term.focus();
  }
}
for(const b of panes)b.onclick=()=>showAnalysis(b.dataset.pane);
$('close-r2').onclick=closeShell;
$('return-terminal').onclick=()=>showAnalysis('code');
document.querySelector('#panels [data-view=output]').addEventListener('click',()=>{
  if(pane==='r2')showAnalysis('code');
  if(consoleView==='terminal')showConsole('terminal');
});
$('png').onclick=()=>$('screen').toBlob(blob=>{if(blob)download('frame.png',blob,'image/png');});
$('download').onclick=()=>{if(result)download(result.name,result.bytes);};
let guestInput,stdin,inputLine='';
function readLine(send){
  if(automaticRun){send(null);return;}
  stdin=send;
  $('program-eof').hidden=consoleView!=='program';
  if(consoleView==='program')programTerm.focus();
}
function sendInput(value){
  const send=stdin;
  stdin=null;
  $('program-eof').hidden=true;
  send(value);
}
function programInput(data){
  if(data==='\x03'){job?.abort();return;}
  if(data.startsWith('\x1b'))return;
  for(const c of data.replace(/\r\n?/g,'\n')){
    if(c==='\x7f'||c==='\b'){
      if(inputLine){inputLine=Array.from(inputLine).slice(0,-1).join('');programTerm.write('\b \b');}
    }else if(c==='\n'||(c>=' '&&inputLine.length<65535)){
      inputLine+=c;programTerm.write(c);
    }
  }
  if(data==='\x04'){
    const line=inputLine;inputLine='';
    sendInput(line||null);
  }else{
    const end=inputLine.lastIndexOf('\n')+1;
    if(end){const lines=inputLine.slice(0,end);inputLine=inputLine.slice(end);sendInput(lines);}
  }
}
$('program-eof').onclick=()=>{
  if(stdin)programInput('\x04');
  else guestInput?.postMessage({input:'\x04'});
  programTerm.focus();
};
async function wasm(action,bytes,signal,preferred){
  if(action==='inspect')return workerCall(new Worker(new URL('./wasm-worker.js',import.meta.url),{type:'module'}),{action,bytes},signal);
  const worker=wasmRunner??=new Worker(new URL('./wasm-worker.js',import.meta.url),{type:'module'});
  try{return await workerCall(worker,{action,bytes,preferred},signal,30000,programLog,readLine,true);}
  catch(e){wasmRunner=null;throw e;}
}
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
const about=$('compiler-about');
let guestIdentity;
about.addEventListener('toggle',async()=>{
  if(!about.open)return;
  $('compiler-local').textContent=backend?'Local compiler: '+backend.version+' · commit not reported by executable':'Local compiler: not connected';
  const guest=$('compiler-guest');guest.replaceChildren();
  const r2=$('r2-version');r2.textContent='radare2: unavailable';
  if(vmAvailable)fetch(new URL('radare2.json',vmBase)).then(r=>r.json()).then(info=>{
    if(!/^[a-f0-9]{40}$/.test(info.commit))return;
    const a=document.createElement('a');a.textContent=info.commit;a.href='https://github.com/radareorg/radare2/commit/'+info.commit;a.target='_blank';a.rel='noopener';
    r2.replaceChildren('radare2 '+info.version+' · ',a);
  }).catch(()=>{});
  if(!vmAvailable){guest.textContent='RV64 guest: unavailable';return;}
  guest.textContent='RV64 guest: loading build identity…';
  try{
    if(!guestIdentity){
      const response=await fetch(new URL('compiler.json',vmBase));
      if(!response.ok)throw Error('Missing build identity');
      const info=await response.json();
      if(typeof info.version!=='string'||!/^[a-f0-9]{40}$/.test(info.commit))throw Error('Invalid build identity');
      guestIdentity=info;
    }
    const a=document.createElement('a');a.textContent=guestIdentity.commit;
    a.href='https://github.com/cfabricorg/cfabric/commit/'+guestIdentity.commit;a.target='_blank';a.rel='noopener';
    guest.replaceChildren('RV64 guest: '+guestIdentity.version+' · ',a);
  }catch{guest.textContent='RV64 guest: version / commit unavailable';}
});
function toBase64(bytes){let text='';for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(text);}
function fromBase64(s){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
// Keep a translation unit selected when visiting a header or another project
// dependency. Imported WebAssembly is inspected directly, never compiled.
function buildPath(){
  if(!active)return null;
  if(isWasm(files.get(active)))return active;
  if(files.has(entry)&&isSource(entry))return entry;
  return isSource(active)?active:[...files.keys()].find(p=>isSource(p)&&!/\.(h|ads)$/i.test(p));
}
function packageMode(){return files.has('cfabric.toml');}
function autoReason(){
  const path=buildPath(),preset=selection();
  if(!ready)return 'Detecting compiler…';
  if(packageMode())return 'CF Package · manual Build / Run';
  if(!path)return 'Select a source file';
  if(isWasm(files.get(path)))return 'Imported WebAssembly';
  if(preset.direct)return 'Direct mode · use Run';
  if(!backend&&lspTask)return 'Auto-build paused · CFLSP analysis';
  if(!backend&&!vmAvailable)return 'Compiler unavailable · prepare toolchain';
  if(!backend&&liveUnavailable)return 'Live guest unavailable · disable Auto-build for manual Build';
  return '';
}
function canAutoBuild(){return auto.checked&&!job&&!autoReason();}
function diagnostics(text){
  const output=$('build-output');
  if(output.textContent!==text){output.textContent=text;output.scrollTop=output.scrollHeight;}
}
function updateBuildStatus(){
  const stale=!!result&&resultRevision!==revision,reason=autoReason();
  const status=job?(manualRun?'Running…':'Building…'):
    auto.checked&&reason&&!packageMode()?reason:
    auto.checked&&!reason&&(live.pending||live.running)?(live.running?'Auto-building…':'Auto-build queued…'):
    buildError?'Build failed · see Build tab':resultRevision===revision?'Up to date':
    packageMode()?'CF Package · manual Build / Run':auto.checked?'Waiting for source':'Manual build';
  $('build-status').textContent=status+(stale?' · showing previous build (stale)':'');
  $('build-status').dataset.stale=String(stale);
  $('build-status').title=buildError;
  const indicator=$('build-indicator');
  indicator.textContent=job?(manualRun?'Running…':'Building…'):
    packageMode()?(buildError?'Build failed':resultRevision===revision?'Up to date':'CF Package'):auto.checked&&reason?'Auto-build paused':
    auto.checked&&(live.pending||live.running)?'Building…':
    buildError?'Build failed':stale?'Stale':!auto.checked?'Auto-build off':result?'Up to date':'';
  indicator.dataset.stale=String(stale);
  indicator.title=$('build-status').textContent;
  $('download').title=stale?'Download previous (stale) build':'Download binary';

}
const live=autoBuild({
  canStart:canAutoBuild,delay:()=>Number(delay.value),
  changed:updateBuildStatus,
  async build(queuedAt){
    const context=buildContext(false,true);
    try{
      const value=await compile(context);
      if(value)value.queuedMs=context.at-queuedAt;
      return {value,context};
    }
    catch(e){throw Object.assign(e,{context});}
  },
  complete({value,context}){
    buildError='';diagnostics(context.output);publishDiagnostics(context);
    if(value){setResult(value);if(autorun.checked&&context.preset.runnable&&isWasm(value.bytes))queueMicrotask(()=>{if(auto.checked&&autorun.checked&&result===value&&resultRevision===revision&&!job)build(true,true);});}
  },
  failed(error){
    buildError=error.message;
    if(error.liveUnavailable)liveUnavailable=true;
    const context=error.context;
    diagnostics((context?.output?context.output+'\n':'')+error.message);
    if(context)publishDiagnostics(context,error);
  }
});
function controls() {
  const t=selection(),path=buildPath(),data=files.get(path),wasmFile=isWasm(data);
  const pkg=packageMode();
  const canRun=pkg?vmAvailable||!!backend?.allowNativeRun:wasmFile||t.runnable&&(t.os==='wasm'||(backend?backend.allowNativeRun:vmAvailable));
  let label=t.os+' · '+t.arch;
  if(t.os==='wasm')label=t.arch;
  if(t.os==='native')label=t.format!=='Executable'?t.format:vmAvailable&&!backend?'RV64 guest':'Native';
  if(pkg)label='CF Package';
  $('configure').firstElementChild.textContent=label;
  const direct=t.direct&&!wasmFile;
  $('build').hidden=auto.checked&&!pkg;
  $('build').disabled=!!job||(pkg?!(vmAvailable||backend?.allowNativeRun):!data||direct);
  $('build').title=direct&&!pkg?'Direct mode runs without emitting a binary':'';
  $('run').disabled=!!job||(!pkg&&!data)||!canRun;
  $('run').title=canRun?'':pkg?'CF Package requires the browser VM or a trusted native bridge':t.os==='native'&&t.runnable?'Native execution requires --allow-native-run':'Cross targets are build-only';
  $('run').hidden=!!job;
  $('stop').hidden=$('stop').disabled=!job;
  $('shell').disabled=!vmAvailable;
  $('sync-shell').disabled=!shellSyncReady||syncBusy;
  $('program-eof').hidden=consoleView!=='program'||(!stdin&&!guestInput);
  const source='./'+(path||'source');
  $('invocation').textContent=pkg?'cfpkg build / run':wasmFile?'Imported WebAssembly':[
    'cfabric',...t.args,'-I .',...(direct?[]:['-o',t.name]),/\s/.test(source)?JSON.stringify(source):source
  ].join(' ');
  updateBuildStatus();
}
function publishDiagnostics(context,error){
  const {project,preset,output}=context;
  const list=context.diagnostics??(!backend&&!preset.direct&&(!error||/Guest build failed \(status 2,|CF Package failed/.test(error.message))?guestDiagnostics(output,project):[]);
  buildMarks=list;showBuildDiagnostics(list,project);markEditor();
}
function invalidate() {
  if(result?.sources&&resultRevision===revision)listing.follow(null);
  revision++;
  buildMarks=[];lspMarks=[];const version=revision;queueMicrotask(()=>{if(revision===version){clearSource();markEditor();}});
  job?.abort();
  inspection?.abort();
  buildError='';diagnostics('');showBuildDiagnostics([],files);
  live.request();
  controls();
}
function stopLiveGuest(){
  liveController?.abort();
  liveWorker?.terminate();
  liveWorker=null;
}
async function guestBuild(context){
  const {automatic,preset,run,project,path,write}=context;
  const {id:target,flags}=preset;
  if(!vmAvailable)throw Error('Compiler unavailable: prepare the browser toolchain, start npm start or import a Wasm module.');
  if(automatic||preset.os==='wasm'){
    if(liveWorker&&liveRam!==ram.value)stopLiveGuest();
    if(!liveWorker){liveRam=ram.value;liveWorker=vmWorker();write('Booting reusable RISC-V Linux…\n');}
    const controller=liveController=new AbortController();
    const signal=context.signal?AbortSignal.any([controller.signal,context.signal]):controller.signal;
    let result;
    try{
      result=await workerCall(liveWorker,{action:'live-build',base:vmBase,files:project,path,target,flags,run:false},
        signal,120000,write,undefined,true);
    }catch(e){
      const stopped=signal.aborted;
      stopLiveGuest();
      throw Object.assign(e,{liveUnavailable:!stopped});
    }
    finally{liveController=null;}
    if(result.failed)throw Error(result.failed);
    if(preset.os==='wasm'&&!result.tool)result.r2Target=target;
    if(!automatic)write('\nGuest build: '+result.guestBuildMs.toFixed(2)+' ms\n');
    return result;
  }
  write('Booting isolated RISC-V Linux…\n');
  const worker=vmWorker();
  if(run&&preset.os==='native'){
    guestInput=worker;
    $('program-eof').hidden=consoleView!=='program';
    if(consoleView==='program')programTerm.focus();
  }
  const r=await workerCall(worker,{action:'build',base:vmBase,files:project,path,target,flags,run},context.signal,120000,(t,channel)=>channel==='program'?programTerm.write(t):write(t));
  if(run&&preset.os==='native')exitLine(r.exit);
  if(r.guestBuildMs!=null)write('\nGuest build: '+r.guestBuildMs.toFixed(2)+' ms\n');
  return r;
}
function buildContext(run,automatic,at=performance.now(),signal){
  const path=buildPath(),project=new Map(snapshot()),preset=selection();
  const context={path,project,preset,run,automatic,at,signal,revision,output:''};
  context.write=text=>{
    // Keep diagnostics bounded; auto-build must not touch the live terminal.
    context.output=(context.output+cleanText(text)).slice(-131072);
    if(!automatic)buildLog(text);
  };
  return context;
}
async function compile(context) {
  const {path,project,preset,run,signal,write,at,cached}=context;
  const data=project.get(path),target=preset.id,flags=preset.flags;
  let r;
  if(cached)r={...cached,frame:undefined,runMs:undefined};
  else if(isWasm(data))r={bytes:data,name:path,mode:'Wasm · imported'};
  else{
    validate(project);
    if(!run&&preset.direct)throw Error('Direct mode requires Run');
    if(run&&!preset.runnable)throw Error('Cross-compiled outputs cannot run directly');
    if(preset.arch==='n64'&&!project.has('ipl3.z64'))throw Error('N64 requires ipl3.z64 in the project root');
    write($('invocation').textContent+'\n');
    if(!backend)r=await guestBuild(context);
    else{
      const response=await fetch('./api/build',{method:'POST',
        headers:{'Content-Type':'application/json','X-CF-Token':backend.token},
        body:JSON.stringify({path,target,flags,run,files:[...project].map(([p,b])=>[p,toBase64(b)])}),signal});
      const info=await response.json();
      if(info.output)write(info.output+'\n');
      context.diagnostics=info.diagnostics||[];
      if(!response.ok)throw Error(info.error||'Build failed');
      if(info.buildMs!=null)write('\nBuild: '+info.buildMs.toFixed(2)+' ms\n');
      if(run&&info.programOutput)programLog(info.programOutput);
      if(run&&info.exit!=null)exitLine(info.exit);
      if(preset.direct){context.runStats=info;return;}
      const {binary,...meta}=info;
      r={...meta,bytes:fromBase64(binary)};
    }
    if(preset.direct){context.runStats=r;return;}
    if(preset.text)r.text=r.disassembly=decoder.decode(r.bytes);
    if(flags.includes('-g'))r.sources=dwarfLines(r.bytes,path,r.metadata);
  }
  if(isWasm(r.bytes)){
    if(!cached)try{
      const analysis=await wasm('inspect',r.bytes,signal);
      r.wat=analysis.text;r.functions=analysis.exports;
    }catch(e){if(signal?.aborted)throw e;write('Inspection: '+e.message+'\n');}
    if(run){
      try{
        const legacy=/\.py$/i.test(path)&&decoder.decode(data).split('\n').every(line=>/^(?:$|\s|#|def )/.test(line));
        const x=await wasm('run',r.bytes,signal,legacy?'run':undefined);
        r.runMs=x.runMs;r.setupMs=x.setupMs;r.frame=x.frame;programTerm.write('\x1b[0m');programLine('\n'+x.text);
      }catch(e){programTerm.write('\x1b[0m');if(signal?.aborted)throw e;programLine('Run: '+e.message);}
    }
  }
  if(!cached)r.wallMs=performance.now()-at;
  return r;
}
async function build(run=false,automatic=false) {
  if(job||(!buildPath()&&!packageMode()))return;
  stopLsp();$('lsp-check').disabled=true;
  if(!shellWorker&&command){command='';term.write('\r\n');}
  if(run){programTerm.reset();$('run-summary').textContent='';$('run-summary').hidden=true;}
  if(!automatic){showPanel('output');showConsole(run?'program':'build');}
  const cached=!packageMode()&&run&&resultRevision===revision&&isWasm(result?.bytes)?result:null;
  const controller=job=new AbortController(),version=revision;
  const {signal}=controller;
  manualRun=run;automaticRun=automatic;
  live.cancel();
  // Wasm runs in the browser, so its compiler guest can stay parked.
  if(!cached&&(packageMode()||selection().os!=='wasm'))stopLiveGuest();
  controls();
  const context=buildContext(run,false,performance.now(),signal);
  context.cached=cached;
  if(!cached){diagnostics('');buildMarks=[];showBuildDiagnostics([],files);markEditor();}
  try{
    // Do not race the single-request HTTP compiler with a superseded auto-build.
    if(!backend&&live.running)signal.addEventListener('abort',stopLiveGuest,{once:true});
    const finished=await live.drain();
    signal.removeEventListener('abort',stopLiveGuest);
    if(signal.aborted)return;
    // Run clicked during the current auto-build can use its unpublished artifact.
    if(!cached&&run&&!backend&&finished?.context.revision===version&&isWasm(finished.value?.bytes)){
      context.cached=finished.value;
      context.write(finished.context.output);
    }
    if(run&&$('run').title)throw Error($('run').title);
    let r;
    if(packageMode()){
      if(backend?.allowNativeRun){
        const response=await fetch('./api/build',{method:'POST',headers:{'Content-Type':'application/json','X-CF-Token':backend.token},body:JSON.stringify({package:true,run,files:[...context.project].map(([p,b])=>[p,toBase64(b)])}),signal});
        const info=await response.json();context.output=info.output||'';
        if(!response.ok)throw Error(info.error||'CF Package failed');
        if(run){programLog(info.programOutput||'');if(info.exit!=null)exitLine(info.exit);}
      }else if(vmAvailable){
        const worker=vmWorker();
        if(run)guestInput=worker;
        controls();
        const reply=await workerCall(worker,{action:'package',base:vmBase,files:context.project,run},signal,120000,(t,channel)=>channel==='program'?programTerm.write(t):context.write(t));
        if(run)exitLine(reply.exit);
      }else throw Error('CF Package requires the browser VM or a trusted native bridge');
      if(!signal.aborted&&version===revision){resultRevision=revision;result=null;renderAnalysis();}
    }else r=await compile(context);
    if(signal.aborted||version!==revision)return;
    buildError='';if(!cached){diagnostics(context.output);publishDiagnostics(context);}
    if(run)runSummary(context,r||context.runStats);
    if(r){
      if(cached?.r2Target&&result?.bytes===r.bytes&&!result.r2Target){
        r={...result,frame:r.frame,runMs:r.runMs,setupMs:r.setupMs};
      }
      setResult(r);buildLog(`${r.bytes.length} bytes · ${r.mode}\n`);
      if(!automatic&&!run&&document.body.dataset.view==='output')showPanel('inspect');
    }
  }catch(e){
    if(!signal.aborted&&version===revision){buildError=e.message;diagnostics(context.output+'\n'+e.message);publishDiagnostics(context,e);showConsole('build');}
    if(run)programLine(signal.aborted?'Stopped':'Build failed — see Build');
  }finally{
    guestInput=stdin=null;inputLine='';job=null;automaticRun=false;
    live.wake();controls();scheduleLsp();
  }
}
$('build').onclick=()=>build();
$('editor').addEventListener('keydown',e=>{
  if(e.key.toLowerCase()!=='s'||e.altKey||e.shiftKey||!(e.metaKey||e.ctrlKey&&!/Mac/.test(navigator.platform)))return;
  e.preventDefault();e.stopPropagation();
  if(e.repeat)return;
  flushSave();
  $('build').click();
},true);
$('run').onclick=()=>build(true);
$('stop').onclick=()=>job?.abort();
$('clear').onclick=()=>clearConsole(consoleView);
function clearConsole(view){
  if(view==='program'){programTerm.clear();$('run-summary').textContent='';$('run-summary').hidden=true;return;}
  if(view==='build'){$('build-output').textContent='';showBuildDiagnostics([],files);return;}
  term.clear();
  if(!shellWorker&&!job){command='';term.write('\r\x1b[2Kcf> ');}
}
function closeShell(){
  shellWorker?.terminate();shellWorker=r2Result=null;
  shellSyncPending?.reject(Error('Linux shell closed'));shellSyncPending=null;
  shellBase=null;shellSyncReady=false;syncBusy=false;
  $('sync-shell').hidden=true;$('sync-shell').textContent='Sync';
  if(pane==='r2')showAnalysis('code');
  $('keys').hidden=true;
  $('shell').textContent='Linux shell';
  // Leave full-screen programs and restore the cursor when closing a running shell.
  if(term.buffer.active.type==='alternate')term.write('\x1b[?1049l');
  term.write('\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[!p\x1b[?25h\r\ncf> ');live.wake();controls();scheduleLsp();
}
$('shell').onclick=()=>shellWorker?closeShell():startShell();
function startShell(){
  showConsole('terminal');
  command='';term.writeln('\r\nBooting isolated RISC-V Linux…');
  const worker=shellWorker=vmWorker();
  shellBase=new Map(snapshot());
  $('shell').textContent='Close shell';$('sync-shell').hidden=false;
  $('sync-shell').title='Waiting for guest sync support';controls();scheduleLsp();
  $('keys').hidden=false;
  if($('keys').clientWidth)term.focus();
  worker.onerror=e=>{log(e.message);closeShell();};
  worker.onmessage=({data})=>{
    if(data.syncAvailable){
      shellSyncReady=true;$('sync-shell').title='Synchronize editor and Linux /project';controls();return;
    }
    if(data.sync!==undefined){
      if(shellSyncPending?.id===data.sync){
        const {resolve,reject}=shellSyncPending;shellSyncPending=null;
        if(data.error)reject(Error(data.error));else resolve(data.files);
      }
      return;
    }
    if(data.ready)resizeShell();
    if(data.log!==undefined)term.write(data.log);
    if(data.error){log(data.error);closeShell();}
  };
  worker.postMessage({action:'shell',base:vmBase,files:shellBase,artifact:result?.bytes});
}
function syncRpc(worker,action,changes){
  return new Promise((resolve,reject)=>{
    const id=++syncCounter;
    shellSyncPending={id,resolve,reject};
    worker.postMessage({action,id,changes});
  });
}
$('sync-shell').onclick=async()=>{
  if(!shellSyncReady||syncBusy)return;
  const worker=shellWorker;
  syncBusy=true;$('sync-shell').textContent='Sync…';controls();
  try{
    const guest=await syncRpc(worker,'sync-pull');
    if(worker!==shellWorker)return;
    const local=new Map(snapshot());
    const {merged,conflicts}=mergeProject(shellBase,local,guest);
    if(conflicts.length)throw Error('Both sides changed these files: '+conflicts.join(', ')+'. Resolve manually before syncing.');
    const actual=sameProject(guest,merged)?guest:await syncRpc(worker,'sync-push',encodeChanges(guest,merged));
    if(worker!==shellWorker)return;
    if(!sameProject(actual,merged))throw Error('Guest changed during synchronization. Retry.');
    if(!sameProject(local,snapshot()))throw Error('Editor changed during synchronization. Retry; no local edits were replaced.');
    shellBase=new Map(merged);
    if(!sameProject(local,merged)){
      const previous=active;
      for(const path of markers.keys())if(!merged.has(path)||!sameBytes(local.get(path),merged.get(path)))markers.delete(path);
      files=merged;tabs=tabs.filter(p=>files.has(p));
      if(previous&&files.has(previous)&&!sameBytes(local.get(previous),files.get(previous)))open(previous,true);
      else if(previous&&!files.has(previous)){
        if(tabs.length||files.size)open(tabs.at(-1)||files.keys().next().value,true);
        else close(previous);
      }else {invalidate();renderTree();renderTabs();scheduleSave();scheduleLsp();}
    }
    $('file-status').textContent='Editor and /project synchronized.';
    $('sync-shell').title='Synchronized — click to sync again';
  }catch(e){
    if(worker===shellWorker){$('file-status').textContent=e.message;alert(e.message);}
  }finally{
    if(worker===shellWorker){syncBusy=false;$('sync-shell').textContent='Sync';controls();}
  }
};
async function queryR2(cmd) {
  if(!result)return log('Build an object or executable first.');
  const bytes=result.bytes;
  await analyzeWasm(result);
  if(result?.bytes!==bytes)return;
  const output=cmd==='afl'?result.afl:cmd==='pdc'||cmd==='pdco'?result.pseudo:result.tool==='r2'?result.disassembly:null;
  log(output||'No r2 output for this build. Check radare2 is installed and the target has machine code.');
}
programTerm.onData(data=>{
  if(stdin)return programInput(data);
  if(guestInput)guestInput.postMessage({input:data});
});
term.onData(data=>{
  if(shellWorker){shellWorker.postMessage({input:shellInput(data)});return;}
  if(job||data.startsWith('\x1b'))return;
  for(const char of data){
    if(char==='\r'){
      term.write('\r\n');const cmd=command.trim();command='';
      if((cmd==='build'||cmd==='run')&&files.has(active)){term.write('cf> ');build(cmd==='run');return;}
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
workspaceMenu({editor,find,analyze:analyzeLsp,term,programTerm,clearConsole,
  downloadFile(path){const data=snapshot().get(path);if(data)download(path.split('/').at(-1),data);}
});
try{
  db=await database();const saved=await restore(db);
  if(saved){
    files=validate(saved.files);tabs=saved.tabs.filter(p=>files.has(p));
    for(const [path,lines] of saved.markers||[])if(files.has(path)&&lines instanceof Set)markers.set(path,lines);
    active=files.has(saved.active)?saved.active:tabs.at(-1);
  }
}catch(e){db=null;log('Local storage unavailable: '+e.message);}
if(active)open(active);else{renderTree();renderTabs();$('editor').hidden=true;}
log('CF IDE · project console. Type help.');term.write('cf> ');
await discover();ready=true;openSharedExample();live.request();controls();scheduleLsp();
