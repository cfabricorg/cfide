import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzeProject} from '../server/lsp.mjs';
import {documentUri,lspRequest,parseLsp} from '../src/lsp.js';
const cf=process.env.CFABRIC;
const files=[['a b.h','static int inc(int x){return x+1;}\n'],['main.c','#include "a b.h"\nint main(void){return inc(2);}\n']].map(([p,s])=>[p,Buffer.from(s).toString('base64')]);
test('LSP frame byte lengths and URI mapping',()=>{
  const root='file:///project',path='a b.c';
  const {uri,bytes}=lspRequest(root,path,'// 🍨\n');
  assert.equal(uri,documentUri(root,path));assert.match(uri,/a%20b.c$/);
  let data=Buffer.from(bytes),count=0;
  while(data.length){const end=data.indexOf('\r\n\r\n'),size=Number(data.subarray(16,end).toString());assert.ok(size>0);JSON.parse(data.subarray(end+4,end+4+size).toString());data=data.subarray(end+4+size);count++;}
  assert.equal(count,6);
  assert.throws(()=>parseLsp(new Uint8Array([0]),uri,root),/framing/);
});
test('real CFLSP on snapshot: diagnostics, outline and header definition',{skip:!cf},async()=>{
  const result=await analyzeProject({path:'main.c',position:{line:1,character:23},files},{cf});
  assert.deepEqual(result.diagnostics,[]);assert.equal(result.symbols[0].name,'main');
  assert.equal(result.definitions[0].path,'a b.h');assert.equal(result.definitions[0].range.start.character,11);
  assert.equal(result.references.length,2);
  const broken=await analyzeProject({path:'main.c',files:[['main.c',Buffer.from('int main(void){return missing;}').toString('base64')]]},{cf});
  assert.match(broken.diagnostics[0].message,/missing/);
});
