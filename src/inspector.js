import {address} from './r2.js';

const row=/^([\s│┌└┐┘├┤┬┴┼─╎╭╰<>┊┆┈]*)(0x[\da-f]+)\s+(?:(\|)\s?|([\da-f]+(?:\.\.)?)\s+)?/i;
const tokens=/0x[\da-f]+|[\w.$@]+|"(?:[^"\\]|\\.)*"|\/\/|;/gi;

export function inspector(setting,showPane){
  const $=id=>document.getElementById(id);
  const output=$('analysis'),selector=$('function'),bar=$('view-options');
  const wide=!matchMedia('(max-width:760px)').matches;
  const lines=setting('lines',wide,draw),bytes=setting('bytes',wide,draw);
  const names=new Map(),locations=new Map();
  let current,selected,pseudo,focus;
  function reset(result){
    names.clear();locations.clear();
    selector.replaceChildren();
    selected=focus=null;
    for(const view of result?.views||[]){
      names.set(view.name,view);
      locations.set(view.addr,view);
      selector.add(new Option(view.name+' · '+view.addr,view.addr));
      if(view.addr===result.addr)selected=view;
      for(const line of view.disassembly.split('\n')){
        const match=line.match(row);
        if(match)locations.set(address(match[2]),view);
      }
    }
    current=result;
  }
  function navigate(addr,other=false){
    selected=locations.get(addr);
    focus=addr;
    const wantPseudo=other?!pseudo:pseudo;
    const hasLine=wantPseudo&&selected.pseudo.split('\n').some(line=>{
      const match=line.match(row);
      return match&&address(match[2])===addr;
    });
    showPane(hasLine?'pseudo':current.wat?'asm':'code');
  }
  selector.onchange=()=>{
    selected=locations.get(selector.value);
    focus=null;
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
    selector.value=selected.addr;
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
        if(!pseudo&&lines.checked)span(el,'flow',prefix);
        span(el,'offset',offset,locations.has(addr)?addr:null,true);
        el.append('  ');
        if(!pseudo&&bytes.checked&&raw)span(el,'raw',raw.padEnd(14)+' ');
        body(el,line.slice(match[0].length),!pseudo);
        if(focus===addr&&!target){target=el;el.classList.add('current');}
      }else{
        body(el,lines.checked||pseudo?line:line.replace(/^[\s│┌└─╎<>]+/,''),false);
      }
      fragment.append(el,'\n');
    }
    output.replaceChildren(fragment);
    output.scrollTop=target?target.offsetTop-output.clientHeight/3:0;
    output.scrollLeft=0;
  }
  return (result,pane)=>{
    if(current!==result)reset(result);
    pseudo=pane==='pseudo';
    const visible=!!selected&&(pseudo||pane==='asm'||(pane==='code'&&!result.wat));
    bar.hidden=!visible;
    output.classList.toggle('listing',visible);
    if(!visible)return false;
    $('columns').hidden=pseudo;
    draw();
    return true;
  };
}
