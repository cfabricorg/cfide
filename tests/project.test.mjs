import {test} from 'node:test';
import assert from 'node:assert/strict';
import {zipSync} from 'fflate';
import {defaultFiles,validate,validPath,pack,unpack,encoder} from '../src/project.js';
import {hex,isWasm,wasmText} from '../src/binary.js';
test('project zip roundtrip preserves hierarchy, empty files and binary bytes',()=>{
  const files=defaultFiles(); files.set('empty.h',new Uint8Array()); files.set('out.bin',new Uint8Array([0,255,124]));
  assert.deepEqual(unpack(pack(files)),files);
});
test('reject unsafe archive paths and file/directory conflicts',()=>{
  for(const path of ['../foo','a/../../b','/etc/passwd','C:/x','a\\b','a//b','__proto__','NUL','a.','a\0b'])assert.equal(validPath(path),false,path);
  assert.throws(()=>unpack(zipSync({'../foo':encoder.encode('bad')})));
  assert.throws(()=>validate(new Map([['a',new Uint8Array()],['a/b',new Uint8Array()]])));
});
test('duplicate ZIP names cannot silently overwrite project files',()=>{
  const zip=Buffer.from(zipSync({'a.c':encoder.encode('one'),'b.c':encoder.encode('two')}));
  zip.write('a.c',zip.lastIndexOf('b.c')); // duplicate name in the central directory
  assert.throws(()=>unpack(zip),/Duplicate import: a.c/);
});
test('hex and Wasm inspection of a valid module',async()=>{
  const bytes=new Uint8Array([0,97,115,109,1,0,0,0]);assert.equal(isWasm(bytes),true);assert.match(hex(bytes),/00 61 73 6d/);assert.match(await wasmText(bytes),/\(module/);
});
test('compact hex lines keep offsets and ASCII aligned',()=>{
  const [first,last]=hex(encoder.encode('1234567890'),9,8).split('\n');
  assert.match(first,/^0x00000000  31 .*38  12345678$/);
  assert.match(last,/^0x00000008  39 +9$/);
  assert.equal(first.indexOf('12345678'),last.lastIndexOf('9'));
});
