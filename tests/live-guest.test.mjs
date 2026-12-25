import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// A tiny in-memory emulator double verifies the worker's request/response
// protocol, parking and reuse without downloading the Linux toolchain.
const emulator=`
export default async ({onConsole})=>{
  globalThis.guestBoots++;
  const HEAPU8=new Uint8Array(24*1024*1024);
  const dec=new TextDecoder(),enc=new TextEncoder();
  let next=256,x,input='',booted=false,reply=false;
  return {HEAPU8,_malloc:n=>{const p=next;next+=n;return p;},_free(){},
    _cfvm_start(b,bn,k,kn,r,rn,d){x=d;return 0;},
    _cfvm_input(p,n){input+=dec.decode(HEAPU8.subarray(p,p+n));return 0;},
    _cfvm_step(){
      globalThis.guestSteps++;
      if(!booted){booted=true;onConsole(enc.encode('~ # '));return;}
      if(reply){reply=false;onConsole(enc.encode('~ # '));return;}
      if(!input)return;
      if(!input.includes('cfide-guest --live'))throw Error('Not a live request');
      input='';
      const view=new DataView(HEAPU8.buffer,x);
      if(view.getUint32(0)!==0x43465132)throw Error('Missing new request');
      const pathSize=view.getUint32(16,true),offset=512+pathSize;
      const nameSize=view.getUint32(offset,true),size=view.getUint32(offset+4,true);
      const file=dec.decode(HEAPU8.subarray(x+offset+8+nameSize,x+offset+8+nameSize+size));
      const target=dec.decode(HEAPU8.subarray(x+20,x+512)).split('\\0')[0];
      globalThis.guestRequests.push({file,target,run:view.getUint32(8,true)});
      const fail=file==='invalid';
      view.setUint32(0,0x43465231);view.setUint32(4,fail?2:0,true);
      view.setUint32(8,fail?0:1,true);view.setBigUint64(16,1234n,true);
      view.setUint32(36,0,true);HEAPU8[x+512]=file.length;
      onConsole(enc.encode(fail?'compiler error\\n':'compiler output\\n'));
      reply=true;
    }
  };
};`;
test('live guest parks after response, reuses boot, handles failure and changes snapshots',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cfide-live-test-'));
  const originalFetch=globalThis.fetch;
  try{
    await writeFile(join(dir,'tinyemu.js'),emulator);
    await writeFile(join(dir,'package.json'),'{"type":"module"}');
    globalThis.fetch=async()=>new Response(new Uint8Array(1),{headers:{'content-encoding':'gzip'}});
    globalThis.guestBoots=globalThis.guestSteps=0;globalThis.guestRequests=[];
    let resolve;
    globalThis.self={postMessage(data){if(data.log===undefined)resolve(data);}};
    await import('../src/vm-worker.js');
    const request=(text,target='wasm/wasm32/Module')=>new Promise((ok,reject)=>{
      const timer=setTimeout(()=>reject(Error('Guest response timed out')),2000);
      resolve=result=>{clearTimeout(timer);ok(result);};
      self.onmessage({data:{base:pathToFileURL(dir+'/').href,action:'live-build',files:new Map([['main.c',new TextEncoder().encode(text)]]),path:'main.c',target,flags:[],run:false}});
    });
    let r=await request('first');
    assert.equal(r.bytes[0],5);
    const steps=guestSteps;
    await new Promise(ok=>setTimeout(ok,20));
    assert.equal(guestSteps,steps);
    r=await request('invalid');assert.match(r.failed,/Guest build failed/);
    r=await request('new source','emit/LLVM/LLVM IR');assert.equal(r.bytes[0],10);
    assert.equal(guestBoots,1);
    assert.deepEqual(guestRequests.map(x=>x.file),['first','invalid','new source']);
    assert.equal(guestRequests.at(-1).target,'emit/LLVM/LLVM IR');
    assert.ok(guestRequests.every(x=>!x.run));
  }finally{globalThis.fetch=originalFetch;await rm(dir,{recursive:true,force:true});}
});
