import {Vim} from '@replit/codemirror-vim';
import {EditorState} from '@codemirror/state';
import {openSearchPanel,closeSearchPanel,findNext,setSearchQuery,SearchQuery} from '@codemirror/search';
import {decoder,isText} from './project.js';
import {locationRow} from './symbol-dialog.js';

const $=id=>document.getElementById(id);
const dialog=$('project-search'),query=$('project-query'),results=$('project-matches');
const matchCase=$('search-case'),wholeWord=$('search-word');

function* matches(files,search){
  for(const [path,data] of files){
    if(!isText(path,data))continue;
    const state=EditorState.create({doc:decoder.decode(data)});
    const cursor=search.getCursor(state);
    while(!cursor.next().done){
      const {from,to}=cursor.value,line=state.doc.lineAt(from);
      yield {path,data,line,from,to};
    }
  }
}

export function editorSearch(editor,snapshot,navigate,analyze){
  let selected,delay;
  function select(index){
    const rows=results.querySelectorAll('button');
    if(!rows.length)return;
    rows[selected]?.classList.remove('current');
    selected=(index+rows.length)%rows.length;
    rows[selected].classList.add('current');
    rows[selected].scrollIntoView({block:'nearest'});
  }
  function search(){
    clearTimeout(delay);delay=null;
    results.replaceChildren();selected=0;
    const summary=$('project-summary');
    if(!query.value){summary.textContent='Search text files in this project';return;}
    const spec=new SearchQuery({search:query.value,literal:true,caseSensitive:matchCase.checked,wholeWord:wholeWord.checked});
    const cursor=matches(snapshot(),spec);
    let count=0;
    function more(){
      for(const {path,data,line,from,to} of cursor){
        const column=from-line.from,number=line.number;
        results.append(locationRow(path,line.text,number,column,to-from,()=>{
          if(snapshot().get(path)!==data){search();return;}
          dialog.close();
          navigate({path,range:{start:{line:number-1,character:column},end:{line:number-1,character:column+to-from}}});
        }));
        if(++count%200===0){
          const button=document.createElement('button');
          button.textContent='Show more matches';button.onclick=()=>{button.remove();more();};
          results.append(button);break;
        }
      }
      summary.textContent=count?count+' match'+(count===1?'':'es')+' shown':'No matches';
    }
    more();select(0);
  }
  function project(text){
    const sel=editor.state.selection.main;
    const selection=!$('editor').hidden&&sel.to-sel.from<512?editor.state.sliceDoc(sel.from,sel.to):'';
    query.value=text??(selection||query.value);
    closeSearchPanel(editor);
    dialog.showModal();query.focus();query.select();search();
  }
  function file(text){
    openSearchPanel(editor);
    if(text){
      editor.dispatch({effects:setSearchQuery.of(new SearchQuery({search:text,literal:true}))});
      findNext(editor);
    }
  }
  dialog.onclose=()=>{clearTimeout(delay);results.replaceChildren();};
  dialog.onkeydown=e=>{
    if(e.key==='Escape'&&!e.isComposing){e.preventDefault();dialog.close();}
  };
  $('close-search').onclick=()=>dialog.close();
  query.oninput=()=>{
    clearTimeout(delay);
    results.replaceChildren();
    delay=setTimeout(search,100);
  };
  matchCase.onchange=wholeWord.onchange=search;
  query.onkeydown=e=>{
    if(!['ArrowDown','ArrowUp','Enter'].includes(e.key)||e.isComposing)return;
    e.preventDefault();
    if(delay)search();
    if(e.key==='Enter')results.children[selected]?.click();
    else select(selected+(e.key==='ArrowDown'?1:-1));
  };
  $('find-project').onclick=()=>project(editor.dom.querySelector('.cm-search input[name=search]')?.value);
  function action(method,name){
    closeSearchPanel(editor);editor.focus();
    analyze(method,editor.state.selection.main.from,name);
  }
  for(const button of $('find-actions').querySelectorAll('[data-symbol]'))
    button.onclick=()=>action(button.dataset.symbol);
  $('find-analyze').onclick=()=>action();
  // Handle Cmd+F before Vim and the browser. Preserve Vim's Ctrl+F on Macs.
  $('editor').addEventListener('keydown',e=>{
    if(e.key.toLowerCase()!=='f'||e.altKey||!(e.metaKey||e.ctrlKey&&!/Mac/.test(navigator.platform)))return;
    e.preventDefault();e.stopPropagation();
    if(e.shiftKey)project();else file();
  },true);
  function command(name,run){
    Vim.defineEx(name,name,(_,params)=>queueMicrotask(()=>run(params.argString?.trim()||undefined)));
  }
  command('find',file);command('grep',project);
  command('rename',name=>action('rename',name));
  command('definition',()=>action('definition'));
  for(const name of ['references','refs','xrefs'])command(name,()=>action('references'));
  command('analyze',()=>action());
  Vim.map('gd',':definition<CR>','normal');
  Vim.map('gr',':references<CR>','normal');
  return {file,project};
}
