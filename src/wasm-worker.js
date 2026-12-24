import {wasmText} from './binary.js';
import {stdio} from './stdio.js';
self.onmessage = async ({data:{action,bytes,preferred}}) => {
  try {
    if (action === 'inspect') {
      const module = await WebAssembly.compile(bytes);
      self.postMessage({text:await wasmText(bytes), exports:WebAssembly.Module.exports(module).filter(e=>e.kind==='function').map(e=>e.name)});
      return;
    }
    const module = await WebAssembly.compile(bytes);
    const env = Object.create(null);
    for (const name of ['sin','cos','tan','sqrt','exp','log','log2','log10','pow','abs','floor','ceil','round','trunc','atan','atan2','asin','acos','sinh','cosh','tanh','hypot','min','max']) env[name] = Math[name];
    env.fmod = (a,b)=>a%b; env.fabs = Math.abs;
    let exit,instance,out='';
    const flush=()=>{if(out){self.postMessage({log:out});out='';}};
    stdio(env,()=>instance.exports.memory,text=>{out+=text;if(out.length>=4096)flush();});
    const wasi_snapshot_preview1 = {proc_exit(code){exit=code; throw new Error('proc_exit');}};
    const imports = {env,wasi_snapshot_preview1};
    for (const i of WebAssembly.Module.imports(module)) {
      if (i.kind !== 'function' || !Object.hasOwn(imports,i.module) || !Object.hasOwn(imports[i.module],i.name)) throw Error(`Unsupported import: ${i.module}.${i.name}`);
    }
    instance = await WebAssembly.instantiate(module,imports);
    const name = [preferred,'main','run','_start'].filter(Boolean).find(key=>typeof instance.exports[key]==='function');
    if (!name) throw Error('No main, run or _start export');
    const start = performance.now(); let result;
    try { result = instance.exports[name](); } catch (e) { if(exit===undefined) throw e; result=exit; }
    flush();
    self.postMessage({text:`${name}() → ${String(result)}`, runMs:performance.now()-start});
  } catch(e) { self.postMessage({error:String(e.message||e)}); }
};
