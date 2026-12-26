import {wasmText} from './binary.js';
import {stdio} from './stdio.js';
let cachedBytes,cachedModule;
const handle = async ({data:{action,bytes,preferred}}) => {
  let finishOutput=()=>{};
  try {
    if (action === 'inspect') {
      const module = await WebAssembly.compile(bytes);
      self.postMessage({text:await wasmText(bytes), exports:WebAssembly.Module.exports(module).filter(e=>e.kind==='function').map(e=>e.name)});
      return;
    }
    const setup=performance.now();
    if(!cachedBytes||cachedBytes.length!==bytes.length||!bytes.every((b,i)=>b===cachedBytes[i])){
      cachedModule=await WebAssembly.compile(bytes);cachedBytes=bytes;
    }
    const module=cachedModule;
    const env = Object.create(null);
    for (const name of ['sin','cos','tan','sqrt','exp','log','log2','log10','pow','abs','floor','ceil','round','trunc','atan','atan2','asin','acos','sinh','cosh','tanh','hypot','min','max']) env[name] = Math[name];
    env.fmod = (a,b)=>a%b; env.fabs = Math.abs;
    let exit,instance,frame,out='';
    // Snapshot the last presented RGBA image. Never transfer live Wasm memory.
    env.cf_present=(ptr,w,h)=>{
      const width=Number(w),height=Number(h),offset=Number(ptr);
      if(![width,height,offset].every(Number.isSafeInteger)||width<1||height<1||
          width>4096||height>4096||width*height>4194304)throw Error('Invalid framebuffer dimensions');
      const view=new Uint8ClampedArray(instance.exports.memory.buffer,offset,width*height*4);
      frame={width,height,pixels:view.slice()};
    };
    const flush=()=>{if(out){self.postMessage({log:out});out='';}};
    const finishText=stdio(env,()=>instance.exports.memory,text=>{out+=text;if(out.length>=4096&&!/\x1b(?:\[[0-9;]{0,48})?$/.test(out))flush();});
    finishOutput=()=>{finishText();flush();};
    env.fflush=()=>{flush();return 0n;};
    env.exit=code=>{exit=code;throw Error('exit');};
    const wasi_snapshot_preview1 = {proc_exit:env.exit};
    const imports = {env,wasi_snapshot_preview1};
    const requested=WebAssembly.Module.imports(module);
    const interactive=requested.some(i=>i.module==='env'&&['read','getchar','fgets','fread'].includes(i.name));
    if(interactive){
      if(!WebAssembly.Suspending||!WebAssembly.promising)throw Error('Interactive Wasm requires JavaScript Promise Integration (JSPI). C getchar/read can run in the RV64 guest; the TypeScript and Python Wasm input examples require JSPI.');
      let line=new Uint8Array(),eof=false;
      async function take(count){
        if(!count||eof)return new Uint8Array();
        if(!line.length){
          flush();
          self.postMessage({stdin:true});
          const text=await new Promise(resolve=>{self.onmessage=e=>resolve(e.data.input);});
          eof=text===null;
          line=new TextEncoder().encode(text??'');
        }
        const newline=line.indexOf(10);
        const chunk=line.subarray(0,newline<0?count:Math.min(count,newline+1));
        line=line.subarray(chunk.length);
        return chunk;
      }
      env.getchar=new WebAssembly.Suspending(async()=>BigInt((await take(1))[0]??-1));
      env.read=new WebAssembly.Suspending(async(fd,ptr,count)=>{
        const size=instance.exports.memory.buffer.byteLength;
        if(Number(fd)!==0||count<0||ptr<0||Number(ptr)+Number(count)>size)return -1n;
        const chunk=await take(Number(count));
        new Uint8Array(instance.exports.memory.buffer,Number(ptr),chunk.length).set(chunk);
        return BigInt(chunk.length);
      });
      // The Python frontend lowers open/read/close to libc imports. Support only
      // stdin, not an arbitrary virtual filesystem or native Python interpreter.
      let allocated=0;
      const limit=1024*1024;
      if(requested.some(i=>i.module==='env'&&i.name==='calloc')){
        env.calloc=(count,size)=>{
          const length=count*size;
          if(count<0n||size<0n||length>BigInt(limit-allocated))throw Error('Wasm stdin allocation limit (1 MiB)');
          // Grow outside the compiler's statically allocated memory. New pages
          // are zeroed by WebAssembly; no fabricated pointer into guest data.
          const memory=instance.exports.memory,ptr=memory.buffer.byteLength,pages=Math.ceil(Math.max(1,Number(length))/65536);
          if(allocated+pages*65536>limit)throw Error('Wasm stdin allocation limit (1 MiB)');
          memory.grow(pages);allocated+=pages*65536;return BigInt(ptr);
        };
      }
      if(requested.some(i=>i.module==='env'&&i.name==='fread')){
        let open=false;
        function cstring(ptr){
          const bytes=new Uint8Array(instance.exports.memory.buffer),start=Number(ptr);
          if(start<0||start>=bytes.length)throw Error('Invalid stdin path');
          const data=bytes.subarray(start,Math.min(start+256,bytes.length)),end=data.indexOf(0);
          if(end<0)throw Error('Invalid stdin path');
          return new TextDecoder().decode(data.subarray(0,end));
        }
        env.fopen=(path,mode)=>{
          if(open||!['/dev/stdin','/proc/self/fd/0'].includes(cstring(path))||!['r','rb'].includes(cstring(mode)))
            throw Error('Wasm fopen supports only one read-only stdin stream');
          open=true;return 1n;
        };
        env.fclose=handle=>{
          if(!open||handle!==1n)return -1n;
          open=false;return 0n;
        };
        env.fread=new WebAssembly.Suspending(async(ptr,size,count,handle)=>{
          if(!open||handle!==1n||size<0n||count<0n||ptr<0n||size*count>BigInt(limit)||
              ptr+size*count>BigInt(instance.exports.memory.buffer.byteLength))throw Error('Invalid Wasm stdin read');
          if(!size||!count)return 0n;
          const length=Number(size*count);let read=0;
          while(read<length){
            const chunk=await take(length-read);
            if(!chunk.length)break;
            new Uint8Array(instance.exports.memory.buffer,Number(ptr)+read,chunk.length).set(chunk);
            read+=chunk.length;
          }
          return BigInt(read)/size;
        });
      }
      env.fgets=new WebAssembly.Suspending(async(ptr,count)=>{
        if(count<2)return 0n;
        const chunk=await take(Number(count)-1);
        if(!chunk.length)return 0n;
        const dest=new Uint8Array(instance.exports.memory.buffer,Number(ptr),chunk.length+1);
        dest.set(chunk);dest[chunk.length]=0;
        return ptr;
      });
    }
    for (const i of requested) {
      if (i.kind !== 'function' || !Object.hasOwn(imports,i.module) || !Object.hasOwn(imports[i.module],i.name)) throw Error(`Unsupported import: ${i.module}.${i.name}`);
    }
    instance = await WebAssembly.instantiate(module,imports);
    const name = [preferred,'main','run','_start'].filter(Boolean).find(key=>typeof instance.exports[key]==='function');
    if (!name) throw Error('No main, run or _start export');
    const start = performance.now(); let result;
    const entry=instance.exports[name];
    try { result = interactive?await WebAssembly.promising(entry)():entry(); } catch (e) { if(exit===undefined) throw e; result=exit; }
    finishOutput();
    self.postMessage({text:`${name}() → ${String(result)}`, runMs:performance.now()-start,setupMs:start-setup,frame},frame?[frame.pixels.buffer]:[]);
  } catch(e) { finishOutput();self.postMessage({error:String(e.message||e)}); } finally {self.onmessage=handle;}
};
self.onmessage=handle;
