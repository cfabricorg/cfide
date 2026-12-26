// A manual popover stays above panels and can also live inside a modal dialog.
export function contextMenu(render){
  const menu=document.createElement('div');
  menu.id='context-menu';menu.popover='manual';menu.role='menu';
  menu.ariaLabel='Context menu';
  let previous;
  function close(restore=false){
    if(!menu.isConnected)return;
    menu.hidePopover();menu.remove();menu.replaceChildren();
    if(restore)previous?.focus({preventScroll:true});
    previous=null;
  }
  function show(target,x,y,keyboard){
    if(menu.contains(target))return;
    close();
    previous=document.activeElement;
    let separator=false;
    function group(){separator=!!menu.childElementCount;}
    function title(text){
      const label=document.createElement('div');
      label.textContent=text;label.className='context-title';menu.append(label);
    }
    function add(label,run,shortcut='',disabled=false){
      if(separator){menu.append(document.createElement('hr'));separator=false;}
      const item=document.createElement('button');
      item.type='button';item.role='menuitem';item.tabIndex=-1;
      item.disabled=disabled;item.ariaLabel=label;
      const span=document.createElement('span');span.textContent=label;item.append(span);
      if(shortcut){
        const hint=document.createElement('kbd');hint.textContent=shortcut;item.append(hint);
      }
      item.onclick=()=>{close(true);run();};
      menu.append(item);
    }
    const anchor=render({target,x,y,keyboard,add,group,title});
    if(anchor){x=anchor.left;y=anchor.bottom;}
    if(!menu.querySelector('button'))return;
    (target.closest('dialog[open],#settings')||document.body).append(menu);
    menu.showPopover();
    const viewport=window.visualViewport;
    const top=viewport?.offsetTop||0,left=viewport?.offsetLeft||0;
    const bottom=top+(viewport?.height??innerHeight),right=left+(viewport?.width??innerWidth);
    const minY=document.documentElement.dataset.host==='mac'?document.querySelector('header').getBoundingClientRect().bottom:top;
    menu.style.maxHeight=Math.max(0,bottom-minY-10)+'px';
    menu.style.left=Math.max(left+5,Math.min(x,right-menu.offsetWidth-5))+'px';
    menu.style.top=Math.max(minY+5,Math.min(y,bottom-menu.offsetHeight-5))+'px';
    menu.scrollTop=0;
    menu.querySelector('button:enabled')?.focus({preventScroll:true});
  }
  document.addEventListener('contextmenu',e=>{
    e.preventDefault();
    show(e.target,e.clientX,e.clientY,false);
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){
      e.preventDefault();e.stopPropagation();
      const r=e.target.getBoundingClientRect();
      show(e.target,r.left,r.bottom,true);return;
    }
    if(!menu.isConnected)return;
    if(e.key==='Escape'||e.key==='Tab'){
      e.preventDefault();e.stopPropagation();close(true);return;
    }
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const items=[...menu.querySelectorAll('button:enabled')],index=items.indexOf(document.activeElement);
    const next=e.key==='Home'?0:e.key==='End'?items.length-1:index+(e.key==='ArrowDown'?1:-1);
    items[(next+items.length)%items.length]?.focus();
  },true);
  document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target))close();},true);
  document.addEventListener('scroll',e=>{
    if(menu.isConnected&&!menu.contains(e.target)&&e.target.contains(previous))close();
  },true);
  document.addEventListener('close',e=>{if(e.target.contains(menu))close();},true);
  window.addEventListener('resize',()=>close());
  window.addEventListener('blur',()=>close());
}
