import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {binaryMap,regionAt,instructionRange,instructionIndex,instructionsAt} from '../src/binary-map.js';
import {parseR2,r2Args} from '../src/r2.js';

// A valid module with one () -> i32 function, const 42; end.
export const wasm=Uint8Array.of(0,97,115,109,1,0,0,0,1,5,1,0x60,0,1,0x7f,3,2,1,0,10,6,1,4,0,0x41,42,0x0b);
test('Wasm distinguishes actual opcode offsets, section framing and locals',()=>{
  assert.equal(WebAssembly.validate(wasm),true);
  const map=binaryMap(wasm);
  for(const [at,kind] of [[0,'header'],[8,'header'],[11,'data'],[19,'header'],[21,'data'],[23,'data'],[24,'code'],[26,'code']])assert.equal(regionAt(map,at)?.kind,kind,'offset '+at);
  const op={offset:24,size:2,bytes:'412a'};
  assert.deepEqual(instructionRange(wasm,map,op),{start:24,end:26,addr:'0x18'});
  assert.equal(instructionRange(wasm,map,{...op,offset:0}),undefined);
  assert.equal(instructionRange(wasm,map,{...op,bytes:'4142'}),undefined);
  assert.equal(instructionRange(wasm,map,{...op,offset:26}),undefined);
  const a={ops:[op,{offset:26,size:1,bytes:'0b'}]};
  const ranges=instructionIndex({bytes:wasm,views:[a]},map);
  assert.equal(instructionsAt(ranges,25,27).length,2);
  assert.equal(instructionsAt(ranges,0,8).length,0);
  assert.equal(instructionsAt(ranges,23,24).length,0);
});

function elf(le){
  // ELF32 header and two program-header entries (one file-backed executable LOAD).
  const bytes=new Uint8Array(0xa0),v=new DataView(bytes.buffer);
  bytes.set([0x7f,69,76,70,1,le?1:2,1]);bytes.set([0x12,0x34,0x56],0x80);
  const w=(p,n)=>v.setUint32(p,n,le),h=(p,n)=>v.setUint16(p,n,le);
  w(28,52);h(40,52);h(42,32);h(44,1);
  w(52,1);w(56,0x80);w(60,0x1000);w(68,3);w(72,10);w(76,5);
  return bytes;
}
test('ELF LE/BE: VA != physical offset, no BSS or ambiguous mapping',()=>{
  for(const le of [true,false]){
    const bytes=elf(le),s={paddr:0x80,vaddr:0x1000,size:3,vsize:10,perm:'r-x'};
    const map=binaryMap(bytes,{segments:[s]});
    assert.equal(regionAt(map,0)?.kind,'header');
    assert.equal(regionAt(map,52)?.kind,'header');
    assert.equal(regionAt(map,0x80)?.kind,'code');
    assert.equal(regionAt(map,0x83),undefined);
    assert.deepEqual(instructionRange(bytes,map,{offset:0x1001,size:2,bytes:'3456'}),{start:0x81,end:0x83,addr:'0x1001'});
    assert.equal(instructionRange(bytes,map,{offset:0x81,size:2,bytes:'3456'}),undefined);
    assert.deepEqual(instructionRange(bytes,map,{offset:0x1000,size:1,bytes:'ff',reloc:true}),{start:0x80,end:0x81,addr:'0x1000',relocated:true});
    assert.equal(instructionRange(bytes,map,{offset:0x1000,size:1,bytes:'12',type:'data'}),undefined);
    assert.equal(instructionRange(bytes,map,{offset:0x1003,size:1,bytes:'00'}),undefined);
    assert.equal(instructionRange(bytes,map,{offset:0x1002,size:2,bytes:'5600'}),undefined);
  }
});
test('native section metadata uses exact file offsets and does not invent code',()=>{
  const bytes=Uint8Array.of(1,2,3,4,1,2,3,4);
  const section={paddr:0,vaddr:0x1000,size:4,vsize:4,perm:'r-x',name:'.text'};
  const data={...section,paddr:4,vaddr:0x2000,perm:'rw-',name:'.data'};
  const op={addr:0x1000,size:2,bytes:'0102'};
  assert.equal(instructionRange(bytes,binaryMap(bytes,{sections:[section,data]}),op)?.start,0);
  const ambiguous=binaryMap(bytes,{sections:[section,{...section,paddr:4}]});
  assert.equal(instructionRange(bytes,ambiguous,op),undefined);
  assert.equal(instructionRange(bytes,binaryMap(bytes,{sections:[data]}),{...op,addr:0x2000}),undefined);
  assert.equal(regionAt(binaryMap(bytes),0),undefined);
  assert.equal(instructionRange(bytes,binaryMap(bytes),op),undefined);
});
test('actual host ELF has truthful header and executable file regions', {skip:process.platform!=='linux'},()=>{
  const bytes=readFileSync('/proc/self/exe'),map=binaryMap(bytes);
  assert.equal(regionAt(map,0)?.kind,'header');
  assert.ok(map.regions.some(r=>r.kind==='code'&&r.start>0));
  assert.ok(map.regions.every(r=>r.start>=0&&r.end<=bytes.length));
});
test('r2 transcript carries file metadata and exact instruction lengths',()=>{
  const marker='\n__CFIDE_SECTION__\n';
  const output=['', '0x18\n0x18 1 3 main','[]','[]','0x18\n 0x18 412a i32.const 42\n 0x1a 0b end','0x18 | return 42;','__CFIDE_OPS__',JSON.stringify({addr:24,ops:[{offset:24,size:2,bytes:'412a'},{offset:26,size:1,bytes:'0b'}]})].join(marker).replace(marker+'__CFIDE_OPS__','\n__CFIDE_OPS__');
  const result=parseR2(output);
  assert.equal(result.views[0].addr,'0x18');
  assert.equal(parseR2(output.slice(0,-5)).views[0].ops.length,0);
  assert.match(parseR2(output.slice(0,-5)).disassembly,/i32.const/);
  assert.equal(instructionIndex({...result,bytes:wasm},binaryMap(wasm,result.metadata)).length,2);
  assert.match(r2Args({os:'wasm',arch:'wasm',format:'Module',name:'program.wasm'}).at(-1),/iSj.*iSSj.*pdfj|pdfj.*iSj.*iSSj/);
});
