import {test} from 'node:test';
import assert from 'node:assert/strict';
import {stdio} from '../src/stdio.js';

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
