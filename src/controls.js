import {platforms,targets,allowed,resolveBuild} from './targets.js';

export function compilerControls(changed) {
  const get=id=>document.getElementById(id);
  const os=get('target'),arch=get('arch'),format=get('format'),flags=get('flags');
  const enabled=new Set(['--wasm-names']);
  let preset;
  function fill(select,values) {
    const old=select.value;
    select.replaceChildren(...[...new Set(values)].map(v=>new Option(v,v)));
    if(values.includes(old)) select.value=old;
    select.disabled=select.length===1;
  }
  function update() {
    const variants=[...targets.values()].filter(t=>t.os===os.value);
    fill(arch,variants.map(t=>t.arch));
    const outputs=variants.filter(t=>t.arch===arch.value);
    fill(format,outputs.map(t=>t.format));
    preset=outputs.find(t=>t.format===format.value);
    flags.replaceChildren(...allowed(preset).map(flag=>{
      const label=document.createElement('label'), box=document.createElement('input');
      box.type='checkbox';box.checked=enabled.has(flag);
      box.onchange=()=>{if(box.checked)enabled.add(flag);else enabled.delete(flag);changed();};
      label.append(box,flag);
      return label;
    }));
  }
  for(const [id,title] of Object.entries(platforms)) os.add(new Option(title,id));
  for(const select of [os,arch,format]) select.onchange=()=>{update();changed();};
  document.addEventListener('pointerdown',e=>{if(!get('options').contains(e.target))get('options').open=false;});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')get('options').open=false;});
  update();
  return ()=>resolveBuild({target:preset.id,flags:allowed(preset).filter(f=>enabled.has(f))});
}
