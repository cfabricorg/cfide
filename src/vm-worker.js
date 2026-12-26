import {validate, encoder, MAX_BYTES} from './project.js';
import {resolveBuild,checkArtifact} from './targets.js';
import {parseR2} from './r2.js';
import {decodeSnapshot,SYNC_DISK} from './sync.js';
const HEADER=512, EXCHANGE=20*1024*1024;
const decoder=new TextDecoder();
function request(files,path,preset,run,artifact,rpc,pkg=false){
  validate(files);
  const size=(rpc||artifact)?.length||0;
  if(size>MAX_BYTES)throw Error('Guest artifact exceeds 16 MiB');
  const bytes=new Uint8Array(!preset&&!rpc?SYNC_DISK:EXCHANGE+Math.ceil(size/512)*512), view=new DataView(bytes.buffer);
  if(preset&&artifact){
    if(preset.os!=='wasm'||!size)throw Error('Expected a Wasm artifact');
    bytes.set(encoder.encode('CFA1'));
    view.setUint32(4,size,true);
    bytes.set(encoder.encode(preset.id),20);
    bytes.set(artifact,HEADER);
    return bytes;
  }
  bytes.set(encoder.encode(pkg?'CFP1':rpc?'CFL1':preset?'CFQ2':'CFS1'));
  view.setUint32(4,preset?preset.mask:size,true);
  view.setUint32(8,+(run&&(pkg||preset?.os==='native')),true);
  view.setUint32(12,files.size,true);
  if(preset)bytes.set(encoder.encode(preset.id),20);
  let offset=HEADER;
  function putName(path,at) {
    const name=encoder.encode(path);
    if(name.length>240)throw Error('Guest path exceeds 240 UTF-8 bytes: '+path);
    view.setUint32(at,name.length,true);
    bytes.set(name,offset);offset+=name.length;
  }
  if(preset)putName(path,16);
  for(const [p,data] of files){
    view.setUint32(offset+4,data.length,true);
    offset+=8;putName(p,offset-8);
    bytes.set(data,offset);offset+=data.length;
  }
  if(size)bytes.set(rpc||artifact,offset);
  return bytes;
}
async function fetchAsset(url,compressed=false){
  const response=await fetch(url);
  if(!response.ok)throw Error('Guest asset unavailable: '+url);
  // Vite preview serves .gz as Content-Encoding: gzip. Fetch already decoded it.
  if(!compressed||response.headers.get('content-encoding')==='gzip')
    return new Uint8Array(await response.arrayBuffer());
  const stream=response.body.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
let instance, shell=false, interactive=false, pending='',nextBuild,syncRequest;
const RUN_MARKER='\x1eCFIDE-RUN\x1f';
let program=false,consolePending='';
function consoleLog(text,flush=false){
  const post=(log,channel)=>{if(log)self.postMessage({log,channel});};
  if(shell)return post(text,'terminal');
  if(!interactive)return post(text,'build');
  if(program)return post(text,'program');
  consolePending+=text;
  const at=consolePending.indexOf(RUN_MARKER);
  if(at!==-1){
    post(consolePending.slice(0,at),'build');
    program=true;post(consolePending.slice(at+RUN_MARKER.length),'program');consolePending='';
  }else if(flush||consolePending.length>=RUN_MARKER.length){
    const n=flush?consolePending.length:consolePending.length-RUN_MARKER.length+1;
    post(consolePending.slice(0,n),'build');consolePending=consolePending.slice(n);
  }
}
function input(text){
  const bytes=encoder.encode(text);
  if(!bytes.length)return;
  // Match the TinyEMU console ring, including any queued boot command.
  const p=bytes.length<=65536&&instance._malloc(bytes.length);
  if(p){
    instance.HEAPU8.set(bytes,p);
    const full=instance._cfvm_input(p,bytes.length);
    instance._free(p);
    if(!full)return;
  }
  self.postMessage({log:'\r\nGuest input buffer full.\r\n'});
}
self.onmessage=async({data})=>{
  if(data.action==='sync-pull'||data.action==='sync-push'){
    if(syncRequest)syncRequest(data);else self.postMessage({sync:data.id,error:'Guest synchronization unavailable'});
    return;
  }
  if(data.resize){
    if(instance&&shell)instance._cfvm_resize?.(data.resize.cols,data.resize.rows);
    return;
  }
  if(data.input!==undefined){
    if(!interactive)return;
    if(pending===null)input(data.input);
    else if(pending.length+data.input.length<=65536)pending+=data.input;
    else self.postMessage({log:'\r\nGuest input buffer full.\r\n'});
    return;
  }
  if(instance){
    if(data.action==='live-build'&&nextBuild)nextBuild(data);
    return;
  }
  try{
    const {base,path,run,files,rpc}=data;shell=data.action==='shell';
    const live=data.action==='live-build',pkg=data.action==='package';
    let preset=shell||rpc||pkg?null:resolveBuild(data);
    if(live&&(preset.direct||run))throw Error('Live guest only builds artifacts');
    interactive=shell||(run&&(pkg||preset?.os==='native'));
    const url=new URL('tinyemu.js',base).href;
    const [{default:factory},bios,kernel,root]=await Promise.all([import(/* @vite-ignore */url),fetchAsset(new URL('bbl64.bin',base).href),fetchAsset(new URL('kernel-riscv64.bin',base).href),fetchAsset(new URL('root.img.gz',base).href,true)]);
    let output='',prompt='',started=false,t0,reply;
    const command=live?'cfide-guest --live; rm -rf /tmp/cfide-* /var/analysis\n':'cfide-guest\n';
    instance=await factory({
      onConsole(bytes){output+=decoder.decode(bytes,{stream:true});},
      locateFile:name=>new URL(name,base).href
    });
    const alloc=data=>{const p=instance._malloc(data.length);if(!p)throw Error('Guest memory allocation failed');instance.HEAPU8.set(data,p);return p;};
    const disk=request(files,path,preset,run,data.artifact,rpc,pkg);
    const b=alloc(bios),k=alloc(kernel),r=alloc(root),x=alloc(disk);
    if(instance._cfvm_start(b,bios.length,k,kernel.length,r,root.length,x,disk.length,data.ram))throw Error('Guest boot failed');instance._free(b);instance._free(k);
    let syncing, syncAvailable=false;
    const syncHeader=()=>new DataView(instance.HEAPU8.buffer,x,HEADER);
    function pollSync(){
      const view=syncHeader(),magic=view.getUint32(0);
      if(!syncAvailable&&magic===0x43465352){ // CFSR
        syncAvailable=true;self.postMessage({syncAvailable:true});
        syncRequest=({action,id,changes})=>{
          if(syncing){self.postMessage({sync:id,error:'A sync is already running'});return;}
          if(changes&&(changes.bytes.length>SYNC_DISK-HEADER||changes.count>1024)){
            self.postMessage({sync:id,error:'Sync request too large'});return;
          }
          if(changes)instance.HEAPU8.set(changes.bytes,x+HEADER);
          const header=syncHeader();
          header.setUint32(4,id,true);header.setUint32(8,changes?.count||0,true);
          header.setUint32(0,action==='sync-pull'?0x43465031:0x43465032);
          syncing={id,t0:performance.now()};
        };
      }
      if(!syncing)return;
      if(magic===0x43465052&&view.getUint32(4,true)===syncing.id){ // CFPR
        const {id}=syncing;syncing=null;
        try{
          if(view.getUint32(8,true))throw Error('Guest changed during sync, or unsupported project files/limits. Retry after checking /project.');
          const count=view.getUint32(12,true),size=view.getUint32(16,true);
          if(size>SYNC_DISK-HEADER)throw Error('Invalid guest sync response');
          const files=decodeSnapshot(instance.HEAPU8.subarray(x+HEADER,x+HEADER+size),count);
          self.postMessage({sync:id,files});
        }catch(e){self.postMessage({sync:id,error:e.message});}
      }else if(!syncing.timedOut&&performance.now()-syncing.t0>30000){
        // Keep the reservation until the guest acknowledges; do not overwrite
        // a request that may still be reading the exchange disk.
        syncing.timedOut=true;
        self.postMessage({sync:syncing.id,error:'Guest sync timed out; wait for the guest or retry later.'});
      }
    }
    function step(){try{
      instance._cfvm_step();
      if(output){
        // Post one batch per emulator step. A prompt can straddle two batches.
        consoleLog(output);
        if(!started){
          prompt+=output;
          if(prompt.includes('~ # ')){
            started=true;
            input(shell?'cfide-guest && cd /project\n':command);
            t0=performance.now();
            if(!shell&&interactive){input(pending);pending=null;}
          }
          prompt=started?'':prompt.slice(-3);
        }else if(shell&&pending!==null){
          prompt+=output;
          if(prompt.includes('Project import failed')||prompt.includes('~ # '))throw Error('Could not open project in shell');
          if(prompt.includes('/project # ')){
            input(pending);pending=null;
            self.postMessage({ready:true});
          }
          prompt=prompt.slice(-24);
        }else if(live){
          prompt=(prompt+output).slice(-128);
        }
        output='';
      }
      if(shell)pollSync();
      if(!shell&&started&&!reply){
        const view=new DataView(instance.HEAPU8.buffer,x,HEADER);
        if(view.getUint32(0)===0x43465231){ // CFR1
          consoleLog('',true);
          const status=view.getUint32(4,true),size=view.getUint32(8,true),exit=view.getUint32(32,true);
          if(rpc){
            if(status||!size||size>8*1024*1024)throw Error('Guest CFLSP unavailable');
            const bytes=instance.HEAPU8.slice(x+HEADER,x+HEADER+size);
            self.postMessage({bytes},[bytes.buffer]);return;
          }
          if(pkg){if(status)throw Error('CF Package failed (exit '+exit+')');self.postMessage({exit});return;}
          if(!status&&preset.direct){self.postMessage({exit});return;}
          if(status||!size||size>MAX_BYTES){
            const error='Guest build failed (status '+status+', compiler exit '+exit+')';
            if(!live)throw Error(error);
            reply={failed:error};
          }else{
            const end=x+HEADER+size;
            const length=view.getUint32(36,true);
            const transcript=length&&length<=1048576?decoder.decode(instance.HEAPU8.subarray(end,end+length)):'';
            const analysis=length<1048576||transcript.includes('\n__CFIDE_OPS__\n')?parseR2(transcript):{};
            if(data.action==='inspect'){
              self.postMessage({analysis});return;
            }
            const bytes=instance.HEAPU8.slice(x+HEADER,end);
            try{checkArtifact(preset,bytes);}catch(e){if(!live)throw e;reply={failed:e.message};}
            reply=reply||{...analysis,bytes,name:preset.os==='native'&&preset.runnable?'program.rv64':preset.name,
              mode:'Emulated RV64 compiler → '+(preset.os==='native'?'RV64 · Linux':preset.arch+' · '+preset.os),guestWallMs:performance.now()-t0,
              guestBuildMs:Number(view.getBigUint64(16,true))/1e6,
              guestRunMs:run&&preset.os==='native'?Number(view.getBigUint64(24,true))/1e6:undefined,exit};
          }
          if(!live){self.postMessage(reply,[reply.bytes.buffer]);return;}
        }
      }
      // Wait until the helper closed the disk and the cleanup command exited.
      // Then park the emulator instead of continuously polling an idle guest.
      if(live&&reply&&prompt.endsWith('~ # ')){
        nextBuild=data=>{
          nextBuild=null;
          try{
            preset=resolveBuild(data);
            if(preset.direct||data.run)throw Error('Live guest only builds artifacts');
            const disk=request(data.files,data.path,preset,false);
            instance.HEAPU8.set(disk,x);
            reply=null;prompt='';t0=performance.now();input(command);
            step();
          }catch(e){self.postMessage({error:e.message});}
        };
        self.postMessage(reply,reply.bytes?[reply.bytes.buffer]:[]);
        return;
      }
      setTimeout(step,0);
    }catch(e){self.postMessage({error:e.message});}}
    step();
  }catch(e){self.postMessage({error:e.message});}
};
