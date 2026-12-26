import {selectAll,toggleComment,undo,undoDepth,redo,redoDepth} from '@codemirror/commands';
import {symbolAt} from './references.js';
import {contextMenu} from './context-menu.js';
import {toggleBreakpoint} from './breakpoints.js';

const $=id=>document.getElementById(id);
const mod=/Mac|iPhone|iPad/.test(navigator.platform)?'⌘':'Ctrl+';
const shiftMod=mod==='⌘'?'⇧⌘':'Ctrl+Shift+';
async function clipboard(operation){
  try{await operation(navigator.clipboard);}
  catch{
    const message=document.createElement('div');
    message.className='clipboard-error';message.role='alert';
    message.textContent='Clipboard unavailable. Use the keyboard shortcut.';
    (document.querySelector('dialog[open]')||document.body).append(message);
    setTimeout(()=>message.remove(),3000);
  }
}

export function workspaceMenu({editor,find,analyze,term,programTerm,clearConsole,downloadFile}){
  contextMenu(({target,x,y,keyboard,add,group,title})=>{
    const near=selector=>target.closest(selector),controls=new Set();
    function control(el,label){
      if(!el||el.hidden||controls.has(el))return;
      controls.add(el);
      add(label||el.ariaLabel||el.textContent.trim()||el.title,()=>{if(el.isConnected)el.click();},'',el.disabled);
    }
    function copy(text,label='Copy'){
      add(label,()=>clipboard(cb=>cb.writeText(text)),'',!text);
    }
    const panel=near('#files,#work,#inspect,#output');
    function maximize(){
      const button=panel?.querySelector('[data-maximize]');
      if(button?.getClientRects().length){group();control(button);}
    }
    const button=near('button,summary'),link=near('a');
    const input=near('input,textarea,select')||near('label')?.control;
    const terminal=near('#terminal')?term:near('#program-output')?programTerm:null;
    const dialog=near('dialog');
    const selection=window.getSelection();
    const selected=selection?.containsNode(target,true)?selection.toString():'';
    if(terminal){
      title(terminal===term?'Terminal':'Program output');
      copy(terminal.getSelection());
      add('Paste',()=>clipboard(async cb=>{const text=await cb.readText();terminal.focus();terminal.paste(text);}),
        '',terminal===programTerm&&$('program-eof').hidden);
      add('Select all',()=>terminal.selectAll());
      group();
      add('Clear',()=>clearConsole(terminal===term?'terminal':'program'));
      if(terminal===term){control($('shell'));control($('sync-shell'));}
      else control($('program-eof'));
      maximize();return;
    }
    if(input?.selectionStart!=null){
      const {selectionStart:start,selectionEnd:end,value}=input;
      const replace=text=>{
        if(input.value!==value)return;
        input.focus();input.setRangeText(text,start,end,'end');
        input.dispatchEvent(new Event('input',{bubbles:true}));
      };
      add('Cut',()=>clipboard(async cb=>{await cb.writeText(value.slice(start,end));replace('');}),mod+'X',start===end||input.readOnly);
      copy(value.slice(start,end));
      add('Paste',()=>clipboard(async cb=>replace(await cb.readText())),mod+'V',input.readOnly);
      add('Select all',()=>{input.focus();input.select();},mod+'A');
      return;
    }
    if(input?.matches('select')){
      title(input.ariaLabel||input.closest('label')?.firstChild?.textContent.trim()||'Options');
      for(const option of input.options)add(option.text,()=>{
        if(!option.isConnected||input.disabled)return;
        input.value=option.value;input.dispatchEvent(new Event('change',{bubbles:true}));
      },option.selected?'✓':'',input.disabled||option.disabled);
      group();copy(input.selectedOptions[0]?.text,'Copy value');
      return;
    }
    if(input?.type==='checkbox'){
      const name=input.closest('label')?.textContent.trim()||input.name;
      control(input,(input.checked?'Disable ':'Enable ')+name);return;
    }
    if(link){control(link,link.download?'Download':'Open link');copy(link.href,'Copy link');return;}
    if(dialog){
      if(near('.example-card'))control(button,'Open '+button.querySelector('strong').textContent);
      else if(near('#import'))control($('file-input'),'Import files / ZIP');
      else control(button);
      if(selected)copy(selected);
      if(near('.locations>*'))copy(near('.locations>*').innerText,'Copy location');
      if(dialog.id==='example-gallery'){group();control($('new-file'));control($('file-input'),'Import files / ZIP');}
      group();add('Close dialog',()=>dialog.close());
      return;
    }
    if(near('#editor')&&!near('.cm-panels,.cm-tooltip')){
      const pos=keyboard?editor.state.selection.main.head:editor.posAtCoords({x,y});
      const caret=pos==null?null:editor.coordsAtPos(pos);
      const onText=caret&&near('.cm-line')&&Math.abs(caret.left-x)<=editor.defaultCharacterWidth;
      const symbol=keyboard||onText?symbolAt(editor.state,pos):null;
      const sel=editor.state.selection.main;
      if(pos!=null&&(sel.empty||pos<sel.from||pos>sel.to))
        editor.dispatch({selection:symbol?{anchor:symbol.from,head:symbol.to}:{anchor:pos}});
      const state=editor.state,{from,to}=state.selection.main,text=state.sliceDoc(from,to);
      const current=()=>editor.state.doc===state.doc&&!$('editor').hidden;
      function command(fn){return ()=>{if(current()){editor.focus();fn(editor);}};}
      if(symbol){
        title(symbol.name);
        const busy=!$('stop').hidden;
        add('Go to definition',command(()=>analyze('definition',symbol.from)),'F12',busy);
        add('Find references',command(()=>analyze('references',symbol.from)),'Shift+F12',busy);
        add('Rename symbol…',command(()=>analyze('rename',symbol.from)),'F2',busy);
        group();
      }
      add('Find in file',command(()=>find.file()),mod+'F');
      add('Find in project',command(()=>find.project()),shiftMod+'F');
      control($('lsp-check'),'Analyze');
      add('Toggle breakpoint',command(view=>toggleBreakpoint(view,pos??sel.head)),'F9');
      group();
      add('Undo',command(undo),mod+'Z',!undoDepth(state));
      add('Redo',command(redo),shiftMod+'Z',!redoDepth(state));
      const replace=insert=>{if(current())editor.dispatch({changes:{from,to,insert},selection:{anchor:from+state.toText(insert).length}});};
      add('Cut',command(()=>clipboard(async cb=>{await cb.writeText(text);replace('');})),mod+'X',!text);
      add('Copy',command(()=>clipboard(cb=>cb.writeText(text))),mod+'C',!text);
      add('Paste',command(()=>clipboard(async cb=>replace(await cb.readText()))),mod+'V');
      add('Select all',command(selectAll),mod+'A');
      add('Toggle comment',command(toggleComment),mod+'/');
      maximize();return keyboard?caret:null;
    }
    const file=near('.file-row,.tab');
    if(file){
      const path=file.firstElementChild.ariaLabel;
      title(path);
      control(file.firstElementChild,'Open file');
      copy(path,'Copy path');
      add('Download file',()=>downloadFile(path));
      if(file.matches('.tab'))control(file.lastElementChild,'Close tab');
      else control(file.lastElementChild,'Delete file…');
      group();
    }else if(button&&!button.matches('.maximize'))control(button,button.title||button.ariaLabel||button.textContent.trim());
    if(selected)copy(selected);
    if(near('#files,#tabs')){
      control($('new-file'),'New file…');control($('examples'),'Add to project…');
      add('Find in project',()=>find.project(),shiftMod+'F');
      control($('export'));
    }else if(near('#inspect')){
      const instruction=near('.instruction');
      if(instruction){
        const offset=instruction.querySelector('button.offset');
        control(offset,offset?.title);
        if(instruction.dataset.addr)copy(instruction.dataset.addr,'Copy address');
        copy(instruction.textContent,'Copy instruction');
      }
      if(near('.hex-view')){
        control($('copy-hex'));control($('copy-offset'));control($('show-asm'));
      }else if(near('#analysis'))copy($('analysis').innerText,'Copy listing');
      if(near('#invocation'))copy($('invocation').innerText,'Copy command');
      group();
      for(const el of panel.querySelectorAll('[data-pane]:not(.selected)'))control(el);
      control($('download'));
    }else if(near('#output')){
      if(near('#image-view')){control($('png'));add('Fit image',()=>$('image-view').ondblclick());}
      if(near('#build-output,#build-diagnostics'))copy($('build-output').textContent,'Copy build log');
      if(near('#build-diagnostics button'))copy(button.textContent,'Copy diagnostic');
      group();
      for(const el of panel.querySelectorAll('[data-console]:not(.selected)'))control(el);
      control($('clear'));
    }else if(near('#work')){
      if(near('#binary-preview'))copy($('binary-preview').textContent,'Copy hex dump');
      if(!$('editor').hidden)add('Find in file',()=>find.file(),mod+'F');
      add('Find in project',()=>find.project(),shiftMod+'F');
      control($('lsp-check'));
      if($('tabs').childElementCount)copy($('path').textContent,'Copy path');
    }else{
      group();
      control($('run'),'Run');control($('stop'));control($('build'),'Build');
      control($('toggle-files'),$('toggle-files').ariaExpanded==='true'?'Hide files':'Show files');
      control(document.querySelector('.brand'),'Settings');
      control($('reset-layout'));control($('export'));
    }
    maximize();
  });
}
