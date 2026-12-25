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
test('reject a compiler without the advertised LSP subcommand',async()=>{
  await assert.rejects(analyzeProject({path:'main.c',files:[...files,['lsp',Buffer.from('int main(void){return 9;}').toString('base64')]]},{cf:process.execPath,cflsp:''}),/does not advertise/);
});
test('real CFLSP on snapshot: diagnostics, outline and header definition',{skip:!cf},async()=>{
  const result=await analyzeProject({path:'main.c',position:{line:1,character:23},files},{cf});
  assert.deepEqual(result.diagnostics,[]);assert.equal(result.symbols[0].name,'main');
  assert.equal(result.definitions[0].path,'a b.h');assert.equal(result.definitions[0].range.start.character,11);
  assert.equal(result.references.length,2);
  const broken=await analyzeProject({path:'main.c',files:[['main.c',Buffer.from('int main(void){return missing;}').toString('base64')]]},{cf});
  assert.match(broken.diagnostics[0].message,/missing/);
});

test('CFLSP resolves cfabric.toml include directories from the snapshot',{skip:!cf},async()=>{
  const project=[
    ['include/math.h','static int inc(int x){return x+1;}\n'],
    ['main.c','#include "math.h"\nint main(void){return inc(2);}\n'],
    ['cfabric.toml','[package]\nname="test-lsp"\nversion="0.1.0"\nlanguage="c"\nkind="bin"\ntoolchain="cfabric"\n[[bin]]\nname="test-lsp"\npath="main.c"\n[profile.dev]\nflags=["-Iinclude"]\n']
  ].map(([p,s])=>[p,Buffer.from(s).toString('base64')]);
  const result=await analyzeProject({path:'main.c',position:{line:1,character:23},files:project},{cf});
  assert.deepEqual(result.diagnostics,[]);
  assert.equal(result.definitions[0].path,'include/math.h');
});
