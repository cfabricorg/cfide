const $=id=>document.getElementById(id);
const main=document.querySelector('main');
const mobile=matchMedia('(max-width:760px), (max-width:1024px) and (pointer:coarse)');
const defaults={files:.17,work:.565,output:.28,hidden:false};
const key='cfide.layout';
let state={...defaults};
try{
  const saved=JSON.parse(localStorage.getItem(key));
  for(const name of ['files','work','output']){
    if(Number.isFinite(saved?.[name])&&saved[name]>0&&saved[name]<1)state[name]=saved[name];
  }
  state.hidden=saved?.hidden===true;
}catch{}
function save(){
  try{localStorage.setItem(key,JSON.stringify(state));}catch{}
}

const splitters=[
  {id:'files-divider',name:'files',axis:'x',sign:1},
  {id:'editor-divider',name:'work',axis:'x',sign:1},
  {id:'output-divider',name:'output',axis:'y',sign:-1}
];
const clamp=(value,min,max)=>Math.round(Math.max(min,Math.min(max,value)));
function measure(){
  const gap=parseFloat(getComputedStyle(main).getPropertyValue('--gutter'));
  const width=Math.max(0,main.clientWidth-gap*(state.hidden?1:2));
  const height=Math.max(0,main.clientHeight-gap);
  const sideMin=Math.min(180,Math.floor(width/(state.hidden?2:3)));
  const filesMin=Math.min(150,sideMin),filesMax=Math.min(400,width-2*sideMin);
  const files=state.hidden?0:clamp(width*state.files,filesMin,filesMax);
  const rest=width-files, bottomMin=Math.min(120,Math.floor(height/2));
  const bottomMax=height-Math.min(145,Math.floor(height/2));
  return {
    files:{total:width,min:filesMin,max:filesMax,value:files},
    work:{total:rest,min:sideMin,max:rest-sideMin,value:clamp(rest*state.work,sideMin,rest-sideMin)},
    output:{total:height,min:bottomMin,max:bottomMax,value:clamp(height*state.output,bottomMin,bottomMax)}
  };
}
function render(){
  main.classList.toggle('files-hidden',state.hidden);
  $('toggle-files').setAttribute('aria-expanded',String(!state.hidden&&main.dataset.maximized!=='work'));
  if(mobile.matches)return;
  const sizes=measure();
  for(const {id,name} of splitters){
    const {value,min,max}=sizes[name], el=$(id);
    main.style.setProperty('--'+(name==='work'?'editor':name)+'-size',value+'px');
    el.setAttribute('aria-valuemin',min);
    el.setAttribute('aria-valuemax',max);
    el.setAttribute('aria-valuenow',value);
    el.setAttribute('aria-valuetext',value+' pixels');
  }
}
function resize(name,value){
  const {min,max,total}=measure()[name];
  if(total)state[name]=clamp(value,min,max)/total;
  render();
}
for(const {id,name,axis,sign} of splitters){
  const el=$(id);
  const coordinate=e=>axis==='x'?e.clientX:e.clientY;
  let drag;
  el.onpointerdown=e=>{
    if(e.button!==0||drag)return;
    e.preventDefault(); // Keep the editor or terminal focused while dragging.
    drag={id:e.pointerId,start:coordinate(e),value:measure()[name].value};
    el.setPointerCapture(e.pointerId);
  };
  el.onpointermove=e=>{
    if(drag?.id===e.pointerId)resize(name,drag.value+sign*(coordinate(e)-drag.start));
  };
  el.onlostpointercapture=e=>{
    if(drag?.id===e.pointerId){drag=null;save();}
  };
  el.onkeydown=e=>{
    const {value,min,max}=measure()[name];
    const delta=axis==='x'?{ArrowLeft:-1,ArrowRight:1}:{ArrowUp:-1,ArrowDown:1};
    const next=e.key==='Home'?min:e.key==='End'?max:
      e.key in delta?value+delta[e.key]*sign*(e.shiftKey?48:16):null;
    if(next===null)return;
    e.preventDefault();resize(name,next);save();
  };
  el.ondblclick=()=>{state[name]=defaults[name];render();save();};
}

const buttons=[...main.querySelectorAll('[data-maximize]')];
const names={files:'files',work:'editor',inspect:'inspector',output:'bottom panel'};
function maximize(panel){
  if(panel)main.dataset.maximized=panel;
  else delete main.dataset.maximized;
  render();
  for(const button of buttons){
    const active=panel===button.dataset.maximize;
    button.setAttribute('aria-pressed',String(active));
    button.title=(active?'Restore ':'Maximize ')+names[button.dataset.maximize];
    button.setAttribute('aria-label',button.title);
    button.textContent=active?'▣':'⛶';
  }
}
for(const button of buttons){
  button.onpointerdown=e=>{
    if($(button.dataset.maximize).contains(document.activeElement))e.preventDefault();
  };
  button.onclick=()=>maximize(main.dataset.maximized===button.dataset.maximize?null:button.dataset.maximize);
}
// A programmatic navigation (e.g. Run) must not leave the target pane hidden.
export function revealPanel(panel){
  if(main.dataset.maximized&&main.dataset.maximized!==panel)maximize(null);
}
$('toggle-files').onclick=()=>{
  state.hidden=$('toggle-files').ariaExpanded==='true';
  maximize(null);
  save();
};
$('reset-layout').onclick=()=>{
  state={...defaults};maximize(null);save();$('menu').hidePopover();
};
mobile.addEventListener('change',()=>maximize(null));
new ResizeObserver(render).observe(main);
maximize(null);
