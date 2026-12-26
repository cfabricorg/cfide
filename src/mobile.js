import {imageView} from './image-view.js';
import {revealPanel} from './layout.js';
const $=id=>document.getElementById(id);
const {body}=document, main=document.querySelector('main');
const viewport=window.visualViewport;
const panels=document.querySelectorAll('#panels [data-view]');
const divider=$('divider');
imageView($('image-view'),$('screen'));
let companion='output';

// Safari pans the visual viewport over the layout viewport when the keyboard opens.
function fitScreen(){
  if(viewport&&viewport.scale!==1)return;
  const height=viewport?.height??innerHeight;
  body.style.setProperty('--height',height+'px');
  body.style.setProperty('--top',(viewport?.offsetTop??0)+'px');
  body.classList.toggle('typing',innerHeight-height>100);
  divider.setAttribute('aria-orientation',matchMedia('(orientation: landscape)').matches?'vertical':'horizontal');
}
viewport?.addEventListener('resize',fitScreen);
viewport?.addEventListener('scroll',fitScreen);
window.addEventListener('resize',fitScreen);
fitScreen();

function settings(open){
  $('configure').setAttribute('aria-expanded',String(open));
  if(!open)$('options').open=false;
}
$('configure').onclick=()=>settings($('configure').ariaExpanded!=='true');
document.addEventListener('pointerdown',e=>{
  if($('configure').ariaExpanded==='true'&&!e.target.closest('#settings,#configure'))settings(false);
});
document.addEventListener('keydown',e=>{if(e.key==='Escape')settings(false);});

export function showPanel(view,split=body.classList.contains('split')){
  settings(false);
  revealPanel(view);
  if(view==='files'||view==='work')split=false;
  else companion=view;
  body.dataset.view=view;
  body.classList.toggle('split',split);
  $('split').setAttribute('aria-pressed',String(split));
  for(const button of panels)button.setAttribute('aria-pressed',String(button.dataset.view===view));
}
for(const button of panels)button.onclick=()=>showPanel(button.dataset.view);
$('split').onclick=()=>showPanel(companion,!body.classList.contains('split'));
showPanel('work');

function resize(percent){
  const value=Math.round(Math.max(25,Math.min(75,percent)));
  main.style.setProperty('--size',value+'%');
  divider.setAttribute('aria-valuenow',value);
}
divider.onpointerdown=e=>{
  e.preventDefault();
  divider.setPointerCapture(e.pointerId);
};
divider.onpointermove=e=>{
  if(!divider.hasPointerCapture(e.pointerId))return;
  const rect=main.getBoundingClientRect();
  const vertical=divider.ariaOrientation==='vertical';
  resize(100*(vertical?(e.clientX-rect.left)/rect.width:(e.clientY-rect.top)/rect.height));
};
divider.onkeydown=e=>{
  const delta={ArrowLeft:-5,ArrowUp:-5,ArrowRight:5,ArrowDown:5}[e.key];
  if(delta){e.preventDefault();resize(Number(divider.ariaValueNow)+delta);}
};

// Like radare2's JSLinux key bar, keep focus on xterm and latch Ctrl for one key.
export function shellKeys(term){
  const ctrl=$('ctrl'), keys=$('keys');
  function latch(on){ctrl.setAttribute('aria-pressed',String(on));}
  keys.onpointerdown=e=>e.preventDefault();
  keys.onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    const key=button.dataset.key, held=ctrl.ariaPressed==='true';
    if(button===$('keyboard')){
      if(document.activeElement===term.textarea)term.blur();
      else term.focus();
    }else if(button===ctrl){
      latch(!held);
      if(!held)term.focus();
    }else{
      const prefix=held?'[1;5':term.modes.applicationCursorKeysMode?'O':'[';
      term.input(key==='esc'?'\x1b':key==='tab'?'\t':'\x1b'+prefix+key);
      latch(false);
    }
  };
  term.textarea.addEventListener('blur',()=>latch(false));
  return data=>{
    if(ctrl.ariaPressed==='true'&&data.length===1){
      latch(false);
      if(/^[a-z@-_ ]$/.test(data))return String.fromCharCode(data.charCodeAt(0)&31);
    }
    return data;
  };
}

// xterm handles wheel and scrollbar drags. On phones also pan the text itself.
export function scrollback(term){
  const el=term.element;
  let y;
  const history=()=>el.classList.toggle('has-history',term.buffer.active.baseY>0);
  term.onRender(history);term.onScroll(history);term.onResize(history);
  term.buffer.onBufferChange(buffer=>{
    el.classList.toggle('alternate',buffer.type==='alternate');
    y=null;
  });
  el.addEventListener('touchstart',e=>{
    y=e.touches.length===1&&term.buffer.active.type==='normal'&&!e.target.closest('.scrollbar')
      ?e.touches[0].clientY:null;
  },{passive:true});
  el.addEventListener('touchmove',e=>{
    if(y==null||term.modes.mouseTrackingMode!=='none'||e.touches.length!==1||!term.buffer.active.baseY)return;
    const height=el.querySelector('.xterm-screen').clientHeight/term.rows;
    const lines=Math.trunc((y-e.touches[0].clientY)/height);
    if(lines){
      e.preventDefault();
      term.scrollLines(lines);
      y-=lines*height;
    }
  },{passive:false});
}
