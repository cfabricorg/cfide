import {validate, encoder, MAX_BYTES} from './project.js';
const HEADER=512, EXCHANGE=20*1024*1024, targetNames=['wasm','native','rv64','x64','arm64'];
const decoder=new TextDecoder();
function request(files,path,target,run){
  validate(files);const bytes=new Uint8Array(EXCHANGE), view=new DataView(bytes.buffer);bytes.set(encoder.encode('CFQ1'));view.setUint32(4,targetNames.indexOf(target),true);view.setUint32(8,+run,true);view.setUint32(12,files.size,true);const name=encoder.encode(path);view.setUint32(16,name.length,true);let offset=HEADER;bytes.set(name,offset);offset+=name.length;
  for(const [p,data] of files){const n=encoder.encode(p);if(offset+8+n.length+data.length>MAX_BYTES+HEADER)throw Error('Guest project exceeds exchange capacity');view.setUint32(offset,n.length,true);view.setUint32(offset+4,data.length,true);offset+=8;bytes.set(n,offset);offset+=n.length;bytes.set(data,offset);offset+=data.length;}
  return bytes;
}
async function fetchAsset(url,compressed=false){const response=await fetch(url);if(!response.ok)throw Error('Guest asset unavailable: '+url);if(!compressed)return new Uint8Array(await response.arrayBuffer());return new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());}
let instance, shell=false;
self.onmessage=async({data})=>{
  if(data.input!==undefined){if(instance&&shell){const input=encoder.encode(data.input);const p=instance._malloc(input.length);try{instance.HEAPU8.set(input,p);if(instance._cfvm_input(p,input.length))self.postMessage({log:'\r\nGuest input buffer full.\r\n'});}finally{instance._free(p);}}return;}
  if(instance)return;
  try{
    const {base,path,target,run,files}=data;shell=data.action==='shell';
    const url=new URL('tinyemu.mjs',base).href;
    const [{default:factory},bios,kernel,root]=await Promise.all([import(/* @vite-ignore */url),fetchAsset(new URL('bbl64.bin',base).href),fetchAsset(new URL('kernel-riscv64.bin',base).href),fetchAsset(new URL('root.img.gz',base).href,true)]);
    let consoleText='',ready=false,started=false,t0;
    instance=await factory({onConsole(bytes){const text=decoder.decode(bytes,{stream:true});consoleText=(consoleText+text).slice(-4096);self.postMessage({log:text});if(!ready&&consoleText.includes('~ # '))ready=true;},locateFile:name=>new URL(name,base).href});
    const alloc=data=>{const p=instance._malloc(data.length);if(!p)throw Error('Guest memory allocation failed');instance.HEAPU8.set(data,p);return p;};
    const b=alloc(bios),k=alloc(kernel),r=alloc(root),x=alloc(shell?new Uint8Array(EXCHANGE):request(files,path,target,run));
    if(instance._cfvm_start(b,bios.length,k,kernel.length,r,root.length,x,EXCHANGE))throw Error('Guest boot failed');instance._free(b);instance._free(k);
    function step(){try{instance._cfvm_step();if(ready&&!started){started=true;if(shell){self.postMessage({ready:true});}else{const cmd=encoder.encode('cfide-guest\n');const p=alloc(cmd);instance._cfvm_input(p,cmd.length);instance._free(p);t0=performance.now();}}
      if(!shell&&started){const header=instance.HEAPU8.subarray(x,x+HEADER);if(header[0]===67&&header[1]===70&&header[2]===82&&header[3]===49){const view=new DataView(header.buffer,header.byteOffset,HEADER),status=view.getUint32(4,true),size=view.getUint32(8,true);if(status||!size||size>MAX_BYTES)throw Error('Guest build failed (status '+status+', compiler exit '+view.getUint32(32,true)+')');const bytes=instance.HEAPU8.slice(x+HEADER,x+HEADER+size);self.postMessage({bytes,name:target==='wasm'?'program.wasm':target==='native'?'program.rv64':'program.o',mode:'Emulated RV64 compiler'+(target==='wasm'?' → Wasm':''),guestWallMs:performance.now()-t0,guestBuildMs:Number(view.getBigUint64(16,true))/1e6,guestRunMs:run&&target==='native'?Number(view.getBigUint64(24,true))/1e6:undefined,exit:view.getUint32(32,true)},[bytes.buffer]);return;}}
      setTimeout(step,0);
    }catch(e){self.postMessage({error:e.message});}}
    step();
  }catch(e){self.postMessage({error:e.message});}
};
