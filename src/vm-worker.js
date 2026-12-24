import {validate, encoder, MAX_BYTES} from './project.js';
import {resolveBuild,checkArtifact} from './targets.js';
const HEADER=512, EXCHANGE=20*1024*1024;
const decoder=new TextDecoder();
function request(files,path,preset,run){
  validate(files);
  const bytes=new Uint8Array(EXCHANGE), view=new DataView(bytes.buffer);
  bytes.set(encoder.encode('CFQ2'));
  view.setUint32(4,preset.mask,true);
  view.setUint32(8,+(run&&preset.os==='native'),true);
  view.setUint32(12,files.size,true);
  bytes.set(encoder.encode(preset.id),20);
  let offset=HEADER;
  function putName(path,at) {
    const name=encoder.encode(path);
    if(name.length>240)throw Error('Guest path exceeds 240 UTF-8 bytes: '+path);
    view.setUint32(at,name.length,true);
    bytes.set(name,offset);offset+=name.length;
  }
  putName(path,16);
  for(const [p,data] of files){
    view.setUint32(offset+4,data.length,true);
    offset+=8;putName(p,offset-8);
    bytes.set(data,offset);offset+=data.length;
  }
  return bytes;
}
async function fetchAsset(url,compressed=false){const response=await fetch(url);if(!response.ok)throw Error('Guest asset unavailable: '+url);if(!compressed)return new Uint8Array(await response.arrayBuffer());return new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());}
let instance, shell=false;
self.onmessage=async({data})=>{
  if(data.resize){
    if(instance&&shell)instance._cfvm_resize?.(data.resize.cols,data.resize.rows);
    return;
  }
  if(data.input!==undefined){if(instance&&shell){const input=encoder.encode(data.input);const p=instance._malloc(input.length);try{instance.HEAPU8.set(input,p);if(instance._cfvm_input(p,input.length))self.postMessage({log:'\r\nGuest input buffer full.\r\n'});}finally{instance._free(p);}}return;}
  if(instance)return;
  try{
    const {base,path,run,files}=data;shell=data.action==='shell';
    const preset=shell?null:resolveBuild(data);
    const url=new URL('tinyemu.js',base).href;
    const [{default:factory},bios,kernel,root]=await Promise.all([import(/* @vite-ignore */url),fetchAsset(new URL('bbl64.bin',base).href),fetchAsset(new URL('kernel-riscv64.bin',base).href),fetchAsset(new URL('root.img.gz',base).href,true)]);
    let consoleText='',ready=false,started=false,t0;
    instance=await factory({onConsole(bytes){const text=decoder.decode(bytes,{stream:true});consoleText=(consoleText+text).slice(-4096);self.postMessage({log:text});if(!ready&&consoleText.includes('~ # '))ready=true;},locateFile:name=>new URL(name,base).href});
    const alloc=data=>{const p=instance._malloc(data.length);if(!p)throw Error('Guest memory allocation failed');instance.HEAPU8.set(data,p);return p;};
    const disk=shell?new Uint8Array(EXCHANGE):request(files,path,preset,run);
    if(shell&&data.artifact){
      disk.set(encoder.encode('CFA1'));
      new DataView(disk.buffer).setUint32(4,data.artifact.length,true);
      disk.set(data.artifact,HEADER);
    }
    const b=alloc(bios),k=alloc(kernel),r=alloc(root),x=alloc(disk);
    if(instance._cfvm_start(b,bios.length,k,kernel.length,r,root.length,x,EXCHANGE))throw Error('Guest boot failed');instance._free(b);instance._free(k);
    function step(){try{instance._cfvm_step();if(ready&&!started){started=true;if(!shell||data.artifact){
        const cmd=encoder.encode('cfide-guest\n'),p=alloc(cmd);
        instance._cfvm_input(p,cmd.length);instance._free(p);t0=performance.now();
      }
      if(shell)self.postMessage({ready:true});}
      if(!shell&&started){const header=instance.HEAPU8.subarray(x,x+HEADER);if(header[0]===67&&header[1]===70&&header[2]===82&&header[3]===49){const view=new DataView(header.buffer,header.byteOffset,HEADER),status=view.getUint32(4,true),size=view.getUint32(8,true);if(status||!size||size>MAX_BYTES)throw Error('Guest build failed (status '+status+', compiler exit '+view.getUint32(32,true)+')');const bytes=instance.HEAPU8.slice(x+HEADER,x+HEADER+size);checkArtifact(preset,bytes);self.postMessage({bytes,name:preset.os==='native'?'program.rv64':preset.name,mode:'Emulated RV64 compiler → '+preset.arch+' · '+preset.os,guestWallMs:performance.now()-t0,guestBuildMs:Number(view.getBigUint64(16,true))/1e6,guestRunMs:run&&preset.os==='native'?Number(view.getBigUint64(24,true))/1e6:undefined,exit:view.getUint32(32,true)},[bytes.buffer]);return;}}
      setTimeout(step,0);
    }catch(e){self.postMessage({error:e.message});}}
    step();
  }catch(e){self.postMessage({error:e.message});}
};
