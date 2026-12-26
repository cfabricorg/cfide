// Transform only the preview. Save PNG always uses the original framebuffer.
export function imageView(view,canvas){
  let scale=1,x=0,y=0;
  const pointers=new Map();
  function draw(){
    const w=view.clientWidth,h=view.clientHeight;
    if(!w||!h||!canvas.width||!canvas.height)return;
    const fit=Math.min(w/canvas.width,h/canvas.height);
    const clamp=(v,limit)=>Math.sign(v)*Math.min(Math.abs(v),Math.max(0,limit));
    x=clamp(x,(canvas.width*fit*scale-w)/2);
    y=clamp(y,(canvas.height*fit*scale-h)/2);
    view.classList.toggle('zoomed',scale>1);
    canvas.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
  }
  new ResizeObserver(draw).observe(view);
  function zoom(factor,from,to=from){
    const next=Math.max(1,Math.min(32,scale*factor));
    const rect=view.getBoundingClientRect();
    const cx=rect.left+rect.width/2,cy=rect.top+rect.height/2;
    // Keep the image point under the pinch midpoint as both fingers move.
    x=to.clientX-cx-(from.clientX-cx-x)*next/scale;
    y=to.clientY-cy-(from.clientY-cy-y)*next/scale;
    scale=next;
    draw();
  }
  function gesture(){
    const [a,b]=pointers.values();
    if(!b)return a;
    return {clientX:(a.clientX+b.clientX)/2,clientY:(a.clientY+b.clientY)/2,
      distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
  }
  view.onpointerdown=e=>{
    if(e.button!==0||pointers.size>=2)return;
    view.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,e);
  };
  view.onpointermove=e=>{
    if(!pointers.has(e.pointerId))return;
    const before=gesture();
    pointers.set(e.pointerId,e);
    const after=gesture();
    zoom(before.distance?after.distance/before.distance:1,before,after);
  };
  view.onlostpointercapture=e=>pointers.delete(e.pointerId);
  function reset(){scale=1;x=y=0;draw();}
  view.ondblclick=reset;
  document.addEventListener('keydown',e=>{
    if(!['+','=','-','0'].includes(e.key))return;
    if(!e.ctrlKey&&!e.metaKey&&e.target!==view)return;
    e.preventDefault();
    if(!view.clientHeight)return;
    if(e.key==='0')return reset();
    const rect=view.getBoundingClientRect();
    zoom(e.key==='-'?0.8:1.25,{clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2});
  });

  // Chromium and Firefox report trackpad pinch as Ctrl+wheel. Safari uses
  // cumulative gesture events, including on touchscreens with pointer events.
  document.addEventListener('wheel',e=>{
    if(e.ctrlKey){
      e.preventDefault();
      if(view.contains(e.target))zoom(Math.exp(-e.deltaY*0.01),e);
    }else if(scale>1&&view.contains(e.target)){
      e.preventDefault();
      x-=e.deltaX;y-=e.deltaY;draw();
    }
  },{passive:false,capture:true});
  let previous=1;
  document.addEventListener('gesturestart',e=>{e.preventDefault();previous=1;},{passive:false});
  document.addEventListener('gesturechange',e=>{
    e.preventDefault();
    if(!pointers.size&&view.contains(e.target))zoom(e.scale/previous,e);
    previous=e.scale;
  },{passive:false});
}
