import {address} from './r2.js';
import {binaryMap,instructionIndex,instructionsAt,offsetText,regionAt} from './binary-map.js';
import {hexView} from './hex-view.js';

const row=/^([\s│┌└┐┘├┤┬┴┼─╎╭╰<>┊┆┈]*)(0x[\da-f]+)\s+(?:(\|)\s?|([\da-f]+(?:\.\.)?)\s+)?/i;
const tokens=/0x[\da-f]+|[\w.$@]+|"(?:[^"\\]|\\.)*"|\/\/|;/gi;

export function inspector(setting,showPane,revealSource){
  const $=id=>document.getElementById(id);
  const output=$('analysis'),selector=$('function'),bar=$('view-options');
  const wide=!matchMedia('(max-width:760px)').matches;
  const lines=setting('lines',wide,draw),bytes=setting('bytes',wide,draw);
  const names=new Map(),locations=new Map(),functions=new Map();
  let current,selected,pseudo,focus,map,ranges=[],hits=[],chosen;
  let followed;
  function showSource(location){
    followed=null;
    revealSource(location);
  }
  function follow(path,line){
    if(!current?.sources)return;
    const next=current.sources.source(path,line);
    if(next&&next===followed)return;
    if(!next&&!followed&&!focus&&!hex.range())return;
    followed=next;
    focus=next?.addr;
    const previous=selected;
    selected=locations.get(focus)||selected;
    chosen=ranges.find(r=>r.view===selected&&r.addr===focus);
    hits=chosen?[chosen]:[];
    hex.selectRange(next&&{start:next.offset,end:next.offset+1});
    if(!output.classList.contains('listing'))return;
    if(previous!==selected)return draw();
    // Keep the listing DOM intact while moving within a function.
    if(selected)updateAction();
    for(const el of output.querySelectorAll('.current'))el.classList.remove('current');
    if(!next)return;
    const matches=output.querySelectorAll('[data-source-offset="'+next.offset+'"]');
    for(const el of matches)el.classList.add('current');
    if(matches.length)output.scrollTop=matches[0].offsetTop-output.clientHeight/3;
  }
  function mapSource(el,source){
    if(!source)return false;
    const position=current.sources.source(source.path,source.line);
    el.dataset.sourceOffset=position.offset;
    return position===followed;
  }
  const action=document.createElement('button');
  action.textContent='Show bytes';action.hidden=true;
  const notice=document.createElement('span');notice.className='mapping-status';
  const pseudoAction=document.createElement('button');pseudoAction.textContent='Show pseudocode';
  pseudoAction.onclick=()=>navigate(focus,true);
  bar.append(action,pseudoAction,notice);
  function goASM(){
    if(!chosen)return;
    selected=chosen.view;focus=chosen.addr;
    showPane(current.wat?'asm':'code');
  }
  const hex=hexView(output,(r,cursor)=>{
    hits=instructionsAt(ranges,r.start,r.end);
    // Keep the current function for shared instructions and ranges crossing functions.
    chosen=hits.find(hit=>hit.view===selected)||hits[0];
    if(chosen){selected=chosen.view;focus=chosen.addr;}else focus=null;
    const unique=new Set(hits.map(hit=>hit.addr));
    const covered=hits.map(hit=>[Math.max(r.start,hit.start),Math.min(r.end,hit.end)]).sort((a,b)=>a[0]-b[0]);
    let count=0,end=r.start;
    for(const [a,b] of covered){count+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);}
    const unmapped=r.end-r.start-count;
    const label=chosen?unique.size+' mapped instruction(s) · '+chosen.view.name+(unmapped?' · '+unmapped+' B without instruction':'')+(hits.some(r=>r.relocated)?' · relocated bytes differ':''):
      regionAt(map,r.start)?.kind==='code'?'No mapped instruction':'No mapped code';
    const source=current.sources?.offset(cursor);
    return {mapped:!!chosen,label:label+(source?' · '+source.path+':'+source.line:'')};
  },goASM,n=>showSource(current.sources?.offset(n)));
  action.onclick=()=>{
    if(!chosen)return;
    showPane('bytes');
  };
  function chooseInstruction(addr){
    focus=addr;
    chosen=ranges.find(r=>r.view===selected&&r.addr===addr);
    hits=chosen?[chosen]:[];hex.selectRange(chosen);
    showSource(current.sources?.address(addr));
    updateAction();
    for(const el of output.querySelectorAll('.instruction[data-addr]'))el.classList.toggle('current',el.dataset.addr===addr);
  }
  function updateAction(){
    action.hidden=pseudo||!focus;action.disabled=!chosen;
    pseudoAction.hidden=pseudo||!focus;
    notice.textContent=followed?'File '+offsetText(followed.offset)+' · 0x'+current.bytes[followed.offset].toString(16).padStart(2,'0'):
      pseudo||!focus?'':chosen?'File '+offsetText(chosen.start)+'–'+offsetText(chosen.end-1)+(chosen.relocated?' · relocated bytes differ':''):'No verified file mapping';
  }
  function reset(result){
    names.clear();locations.clear();functions.clear();
    selector.replaceChildren();
    selected=focus=chosen=followed=null;hits=[];
    map=binaryMap(result?.bytes,result?.metadata);
    const shown=new Map();
    hex.reset(result?.bytes,map);
    for(const view of result?.views||[]){
      names.set(view.name,view);functions.set(view.addr,view);shown.set(view,new Set());
      locations.set(view.addr,view);
      selector.add(new Option(view.name+' · '+view.addr,view.addr));
      if(view.addr===result.addr)selected=view;
      for(const line of view.disassembly.split('\n')){
        const match=line.match(row);
        if(match){const addr=address(match[2]);locations.set(addr,view);shown.get(view).add(addr);}
      }
    }
    ranges=instructionIndex(result,map).filter(r=>shown.get(r.view)?.has(r.addr));
    current=result;
  }
  function navigate(addr,other=false){
    followed=null;
    if(!(other&&addr===focus&&selected))selected=locations.get(addr);
    focus=addr;hits=[];chosen=null;
    const wantPseudo=other?!pseudo:pseudo;
    const hasLine=wantPseudo&&selected.pseudo.split('\n').some(line=>{
      const match=line.match(row);
      return match&&address(match[2])===addr;
    });
    if(!hasLine){chosen=ranges.find(r=>r.view===selected&&r.addr===addr);hex.selectRange(chosen);}
    showPane(hasLine?'pseudo':current.wat?'asm':'code');
    showSource(current.sources?.address(addr));
  }
  selector.onchange=()=>{
    selected=functions.get(selector.value);
    showSource(null);
    focus=chosen=null;hits=[];hex.selectRange(null);
    draw();
  };
  function span(parent,kind,text,addr,other=false){
    const el=document.createElement(addr?'button':'span');
    el.className=kind;
    el.textContent=text;
    if(addr){
      el.title=other?(pseudo?'Show instruction':'Show pseudocode'):'Go to '+addr;
      el.onclick=()=>navigate(addr,other);
    }
    parent.append(el);
    return el;
  }
  // The local compiler can fall back to objdump without an r2 instruction index.
  function drawObjdump(){
    const fragment=document.createDocumentFragment();
    let section,target;
    for(const line of current.disassembly.split('\n')){
      const heading=line.match(/^Disassembly of section (?:__TEXT,)?(.+):$/);
      if(heading)section=heading[1];
      const match=line.match(/^(\s*)([\da-f]+):\s+/i);
      const source=match&&current.sources.address('0x'+match[2],section);
      if(source){
        fragment.append(match[1]);
        const button=span(fragment,'offset',match[2],match[2]);
        if(mapSource(button,source)){
          target??=button;button.classList.add('current');
        }
        button.title=source.path+':'+source.line;
        button.onclick=()=>showSource(source);
        fragment.append(line.slice(match[1].length+match[2].length));
      }else fragment.append(line);
      fragment.append('\n');
    }
    output.replaceChildren(fragment);
    if(target)output.scrollTop=target.offsetTop-output.clientHeight/3;
  }
  function body(parent,text,asm){
    let pos=0,comment=false;
    for(const m of text.matchAll(tokens)){
      const token=m[0],hex=token.startsWith('0x');
      const addr=hex?address(token):names.get(token)?.addr;
      const link=locations.has(addr);
      if(token==='//'||(!pseudo&&token===';'))comment=true;
      const kind=link?'ref':comment?'comment':hex||/^\d+$/.test(token)?'number':
        token.startsWith('"')?'string':
        asm||/^(if|else|goto|return|while|do|break|switch|case|for)$/.test(token)?'keyword':
        /^(void|int|char|long|unsigned|u?int\d+_t|float|double|bool)$/.test(token)?'type':'';
      asm=false;
      if(!kind||comment&&!link)continue;
      if(comment)span(parent,'comment',text.slice(pos,m.index));
      else parent.append(text.slice(pos,m.index));
      span(parent,kind,token,link?addr:null);
      pos=m.index+token.length;
    }
    if(comment)span(parent,'comment',text.slice(pos));
    else parent.append(text.slice(pos));
  }
  function draw(){
    if(!selected)return;
    updateAction();
    selector.value=selected.addr;
    const highlighted=new Set(hits.filter(r=>r.view===selected).map(r=>r.addr));
    const text=pseudo?selected.pseudo:selected.disassembly;
    if(!text){output.textContent='No pseudocode for this function.';return;}
    const fragment=document.createDocumentFragment();
    let target;
    for(const line of text.split('\n')){
      const el=document.createElement('span');
      el.className='instruction';
      const match=line.match(row);
      if(match){
        const [,prefix,offset,,raw]=match,addr=address(offset);
        el.dataset.addr=addr;
        if(!pseudo&&lines.checked)span(el,'flow',prefix);
        const source=current.sources?.address(addr);
        const offsetButton=span(el,'offset',offset,locations.has(addr)||source?addr:null,true);
        if(!pseudo){
          offsetButton.title='Select instruction '+addr;
          offsetButton.onclick=()=>chooseInstruction(addr);
          el.onclick=e=>{
            if(!e.target.closest('button')&&getSelection()?.isCollapsed)chooseInstruction(addr);
          };
        }else if(source&&!locations.has(addr)){
          offsetButton.title='Show source';
          offsetButton.onclick=()=>showSource(source);
        }
        if(source)offsetButton.title+=' · '+source.path+':'+source.line;
        el.append('  ');
        if(!pseudo&&bytes.checked&&raw)span(el,'raw',raw.padEnd(14)+' ');
        body(el,line.slice(match[0].length),!pseudo);
        const matchSource=mapSource(el,source);
        if(followed?matchSource:focus===addr||!pseudo&&highlighted.has(addr)){
          if(!target)target=el;
          el.classList.add('current');
        }
      }else{
        body(el,lines.checked||pseudo?line:line.replace(/^[\s│┌└─╎<>]+/,''),false);
      }
      fragment.append(el,'\n');
    }
    output.replaceChildren(fragment);
    output.scrollTop=target?target.offsetTop-output.clientHeight/3:0;
    output.scrollLeft=0;
  }
  function render(result,pane){
    if(current!==result)reset(result);
    pseudo=pane==='pseudo';
    const bytesVisible=pane==='bytes'&&!!result?.bytes;
    hex.show(bytesVisible);
    const visible=!!selected&&(pseudo||pane==='asm'||(pane==='code'&&!result.wat));
    const objdump=pane==='code'&&result?.tool==='objdump'&&!!result.sources;
    bar.hidden=!visible;
    output.classList.toggle('listing',visible||objdump);
    if(objdump){drawObjdump();return true;}
    if(!visible)return bytesVisible;
    $('columns').hidden=pseudo;
    draw();
    return true;
  }
  return {render,follow};
}
