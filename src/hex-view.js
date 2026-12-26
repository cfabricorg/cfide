import {offsetText,regionAt,regionWindow} from './binary-map.js';
const PAGE=4096,hex=b=>b.toString(16).padStart(2,'0');
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));

// A bounded DOM window lets the user navigate the full artifact, not just
// the first 64 KiB. Selection is independent of page, column count and pane.
export function hexView(output,onSelection,onASM,onCursor){
  const toolbar=document.createElement('div');
  toolbar.id='byte-options';toolbar.hidden=true;
  const controls=document.createElement('div'),legend=document.createElement('div'),status=document.createElement('div');
  legend.className='hex-legend';status.className='hex-status';status.setAttribute('role','status');
  toolbar.append(controls,legend,status);output.before(toolbar);
  function button(label,fn){
    const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;controls.append(b);return b;
  }
  const prev=button('‹ Page',()=>changePage(-1)),next=button('Page ›',()=>changePage(1));
  const go=document.createElement('input');go.type='text';go.placeholder='0x…';go.setAttribute('aria-label','Go to file offset (hex)');
  controls.append(go);go.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();jump();}};
  button('Go',jump);
  const extend=button('Extend',()=>{extend.ariaPressed=String(extend.ariaPressed!=='true');});
  extend.ariaPressed='false';extend.title='Extend selection with the next tap or click';
  const copyHex=button('Copy hex',()=>copy(selectionHex())),copyOffset=button('Copy offset',()=>copy(offsetText(range().start)));
  const asm=button('Show ASM',onASM);
  copyHex.id='copy-hex';copyOffset.id='copy-offset';asm.id='show-asm';
  for(const [kind,label] of [['header','Header'],['code','Executable'],['data','Other region'],['unknown','Unknown']]){
    const span=document.createElement('span');span.className='hex-'+kind;span.textContent=label;legend.append(span);
  }
  let mouseClick=false,bytes,map,active=false,page=0,columns=16,anchor=null,cursor=null,drag=null,feedback='',cells=[],widthDrawn;
  const ctx=document.createElement('canvas').getContext('2d');
  function range(){return anchor==null?null:{start:Math.min(anchor,cursor),end:Math.max(anchor,cursor)+1};}
  function selectionHex(){const r=range();return r?Array.from(bytes.subarray(r.start,r.end),hex).join(' '):'';}
  async function copy(text){
    try{await navigator.clipboard.writeText(text);status.textContent=feedback+' · Copied';}
    catch{status.textContent=feedback+' · Clipboard unavailable; use keyboard copy for bytes.';}
  }
  function jump(){
    const value=go.value.trim(),n=Number(value);
    go.setCustomValidity(/^0x[0-9a-f]+$/i.test(value)&&Number.isSafeInteger(n)&&n>=0&&n<bytes.length?'':'Enter a file offset in hex, e.g. 0x20');
    if(!go.reportValidity())return;
    select(n,extend.ariaPressed==='true');extend.ariaPressed='false';output.focus({preventScroll:true});
  }
  function changePage(delta){
    page=clamp(page+delta*PAGE,0,Math.floor((bytes.length-1)/PAGE)*PAGE);
    draw();output.scrollTop=0;
  }
  function paintSelection(scroll=false){
    const r=range();
    for(const cell of cells){
      const on=r&&cell.offset>=r.start&&cell.offset<r.end;
      for(const el of cell.elements)el.classList.toggle('hex-selected',!!on);
    }
    const selected=cursor!=null;
    copyHex.disabled=copyOffset.disabled=extend.disabled=!selected;
    prev.disabled=!page;next.disabled=page+PAGE>=bytes.length;
    go.disabled=!bytes.length;
    if(selected){
      const region=regionAt(map,cursor);
      if(document.activeElement!==go)go.value=offsetText(cursor);
      const info=onSelection(r,cursor);
      feedback=offsetText(r.start)+(r.end-r.start>1?'–'+offsetText(r.end-1):'')+' · '+(r.end-r.start)+' B · At '+offsetText(cursor)+': '+(region?.name||'Unknown region')+' · '+info.label;
      asm.disabled=!info.mapped;
      if(scroll)reveal(cursor);
    }else{
      asm.disabled=true;
      feedback=offsetText(page)+' · '+bytes.length+' B · Select bytes';
      go.value=offsetText(page);
    }
    status.textContent=feedback;
  }
  function reveal(n){
    const row=cells[n-page]?.elements[0].closest('.hex-row');
    if(!row)return;
    const top=row.offsetTop,bottom=top+row.offsetHeight;
    if(top<output.scrollTop)output.scrollTop=top;
    else if(bottom>output.scrollTop+output.clientHeight)output.scrollTop=bottom-output.clientHeight;
  }
  function select(n,keep=false,scroll=true){
    if(!bytes?.length)return;
    n=clamp(n,0,bytes.length-1);
    if(!keep||anchor==null)anchor=n;
    cursor=n;
    const targetPage=Math.floor(n/PAGE)*PAGE;
    if(targetPage!==page){page=targetPage;draw();}
    paintSelection(scroll);
    onCursor(n);
  }
  function draw(){
    if(!active||!output.clientWidth)return;
    const style=getComputedStyle(output);
    ctx.font=style.fontSize+' '+style.fontFamily;
    const width=output.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight);
    widthDrawn=output.clientWidth;
    columns=[16,8,4,2,1].find(n=>(13+4*n)*ctx.measureText('0').width<=width)||1;
    const fragment=document.createDocumentFragment();cells=[];
    const regions=regionWindow(map,page,Math.min(page+PAGE,bytes.length));
    for(let i=page;i<Math.min(page+PAGE,bytes.length);i+=columns){
      const row=document.createElement('span');row.className='hex-row';
      const offset=document.createElement('button');offset.className='hex-offset';offset.textContent='0x'+i.toString(16).padStart(8,'0');
      offset.tabIndex=-1; // The dump itself handles keyboard navigation.
      offset.onclick=e=>{select(i,e.shiftKey||extend.ariaPressed==='true',false);extend.ariaPressed='false';};
      row.append(offset,'  ');
      const ascii=document.createElement('span');
      for(let j=0;j<columns;j++){
        const at=i+j;
        if(at>=bytes.length){row.append('   ');continue;}
        const region=regions[at-page],kind=region?.kind||'unknown';
        const elements=[hex(bytes[at]),bytes[at]>=32&&bytes[at]<127?String.fromCharCode(bytes[at]):'.'].map(text=>{
          const el=document.createElement('span');el.className='hex-cell hex-'+kind;el.dataset.offset=String(at);el.title=offsetText(at)+' · '+(region?.name||'Unknown region');el.textContent=text;return el;
        });
        row.append(elements[0],' ');ascii.append(elements[1]);cells.push({offset:at,elements});
      }
      row.append(' ',ascii);fragment.append(row,'\n');
    }
    output.replaceChildren(fragment);
    paintSelection();
  }
  function cell(target){const el=target?.closest?.('.hex-cell');return el&&output.contains(el)?Number(el.dataset.offset):null;}
  output.addEventListener('contextmenu',e=>{
    if(!active)return;
    const n=cell(e.target),r=range();
    if(n!=null&&(!r||n<r.start||n>=r.end))select(n,false,false);
    if(e.target.matches('.hex-offset'))e.target.click();
  });
  output.addEventListener('pointerdown',e=>{
    if(!active||e.button!==0)return;
    mouseClick=false;
    if(e.pointerType!=='mouse')return;
    const n=cell(e.target);if(n==null)return;
    e.preventDefault();output.focus({preventScroll:true});
    select(n,e.shiftKey||extend.ariaPressed==='true',false);extend.ariaPressed='false';
    mouseClick=true;drag=e.pointerId;output.setPointerCapture(drag);
  });
  output.addEventListener('pointermove',e=>{
    if(drag!==e.pointerId)return;
    const n=cell(document.elementFromPoint(e.clientX,e.clientY));
    if(n!=null&&cursor!==n)select(n,true,false);
  });
  output.addEventListener('lostpointercapture',()=>{drag=null;});
  output.addEventListener('click',e=>{
    if(!active)return;
    if(mouseClick){mouseClick=false;return;}
    if(e.detail===0)return;
    const n=cell(e.target);if(n==null)return;
    select(n,e.shiftKey||extend.ariaPressed==='true',false);extend.ariaPressed='false';
  });
  output.addEventListener('keydown',e=>{
    if(!active||e.ctrlKey||e.metaKey||e.altKey)return;
    const n=cursor??page;
    const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns,PageUp:-PAGE,PageDown:PAGE}[e.key];
    const target=e.key==='Home'?n-n%columns:e.key==='End'?n-n%columns+columns-1:delta!=null?n+delta:null;
    if(target==null)return;
    e.preventDefault();select(target,e.shiftKey);
  });
  output.addEventListener('copy',e=>{
    if(!active||!range()||!getSelection()?.isCollapsed)return;
    e.clipboardData.setData('text/plain',selectionHex());e.preventDefault();
  });
  new ResizeObserver(()=>{
    if(!output.clientWidth)widthDrawn=0;
    else if(active&&output.clientWidth!==widthDrawn)draw();
  }).observe(output);
  return {
    range,
    reset(data,mapping){bytes=data;map=mapping;page=0;anchor=cursor=null;widthDrawn=undefined;extend.ariaPressed='false';},
    show(visible){
      active=visible;toolbar.hidden=!active;output.classList.toggle('hex-view',active);
      if(active){
        output.tabIndex=0;output.setAttribute('aria-label','Hex dump: arrows to select, Shift to extend');draw();
        if(anchor!=null)reveal(anchor);
      }
      else{output.removeAttribute('tabindex');output.removeAttribute('aria-label');}
    },
    selectRange(r){
      const previous=page;
      if(r){anchor=r.start;cursor=r.end-1;page=Math.floor(r.start/PAGE)*PAGE;}
      else anchor=cursor=null;
      if(active){
        if(previous!==page)draw();else paintSelection();
        if(r)reveal(r.start);
      }
    }
  };
}
