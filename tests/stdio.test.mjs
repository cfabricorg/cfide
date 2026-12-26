import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stdio,memoryImports} from '../src/stdio.js';

test('Wasm TypeScript console accepts scalar and UTF-16 parts',()=>{
  const memory=new WebAssembly.Memory({initial:1}),view=new DataView(memory.buffer),env={};
  let output='';
  stdio(env,()=>memory,text=>output+=text);
  const text='Sum 🐈 = ';
  view.setBigUint64(8,BigInt(text.length),true);
  for(let i=0;i<text.length;i++)view.setUint16(16+i*2,text.charCodeAt(i),true);
  view.setBigUint64(64,0n,true);
  view.setBigUint64(72,0n,true);
  view.setBigUint64(120,1n,true);
  view.setFloat64(128,5050,true);
  view.setBigUint64(176,2n,true);
  view.setBigUint64(184,1n,true);
  env.__cf_ts_log_parts(64n,3n);
  assert.equal(output,text+'5050true\n');
  assert.throws(()=>env.__cf_ts_log_parts(64n,100000000n),/Invalid TypeScript log parts/);
  view.setBigUint64(64,3n,true);
  assert.throws(()=>env.__cf_ts_log_parts(64n,1n),/Unsupported TypeScript log part/);
});

test('Wasm heap grows beyond static memory, reuses freed blocks and checks bounds',()=>{
  const memory=new WebAssembly.Memory({initial:1}),env={};
  memoryImports(env,()=>memory);
  const a=env.malloc(16n),b=env.malloc(20n);
  assert.equal(a,65536n);
  env.memset(a,65n,16n);env.memcpy(b,a,16n);
  const data=new Uint8Array(memory.buffer);
  assert.equal(data[Number(b)+15],65);
  env.free(a);
  assert.equal(env.calloc(4n,4n),a);
  assert.equal(data[Number(a)],0);
  assert.throws(()=>env.malloc(1048576n),/allocation limit/);
  assert.throws(()=>env.free(b+1n),/Invalid Wasm free/);
  assert.throws(()=>env.memcpy(a,-1n,5n),RangeError);
});
