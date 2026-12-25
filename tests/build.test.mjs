import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildProject} from '../server/build.mjs';
import {start} from '../server/main.mjs';
const cf=process.env.CFABRIC;
const request={path:'main.c',target:'wasm',files:[['main.c',Buffer.from('#include "n.h"\nint main(void){return N;}').toString('base64')],['n.h',Buffer.from('#define N 42\n').toString('base64')],['empty.h','']]};
test('reject traversal, malformed files, and native execution without opt-in',async()=>{
  await assert.rejects(buildProject({...request,files:[['../main.c','']]}),/Invalid project/);
  await assert.rejects(buildProject({...request,files:[['main.c','?']]}),/Invalid project/);
  await assert.rejects(buildProject({...request,target:'native',run:true}),/disabled/);
});
test('real compiler: C header, TypeScript, Python, Wasm, native and RV64 object',{skip:!cf},async()=>{
  const output=await buildProject(request,{cf});assert.equal(output.mode,'Native compiler → Wasm');
  const {instance}=await WebAssembly.instantiate(Buffer.from(output.binary,'base64'));assert.equal(instance.exports.main(),42n);
  for(const [path,source] of [['sum.ts','function run(): number { return 42; }'],['sum.py','def run():\n    return 42\n']]){
    const r=await buildProject({path,target:'wasm',files:[[path,Buffer.from(source).toString('base64')]]},{cf});const {instance}=await WebAssembly.instantiate(Buffer.from(r.binary,'base64'));assert.equal(Number(instance.exports.run()),42);
  }
  const native=await buildProject({...request,target:'native',run:true},{cf,allowNativeRun:true});assert.equal(native.exit,42);assert.equal(native.programOutput,'');assert.ok(native.runMs>=0);
  const rv=await buildProject({...request,target:'rv64'},{cf});const elf=Buffer.from(rv.binary,'base64');assert.equal(elf.readUInt16LE(18),243);
});
test('loopback session checks and API build',{skip:!cf},async()=>{
  const server=await start({cf});const root=`http://127.0.0.1:${server.address().port}`;
  try{const {token}=await (await fetch(root+'/api/session')).json();assert.ok(token);const response=await fetch(root+'/api/build',{method:'POST',headers:{'Content-Type':'application/json','X-CF-Token':token},body:JSON.stringify(request)});assert.equal(response.status,200);assert.ok((await response.json()).binary);assert.equal((await fetch(root+'/api/build',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);assert.equal((await fetch(root+'/api/session',{headers:{Origin:'https://example.com'}})).status,403);}finally{await new Promise(ok=>server.close(ok));}
});
