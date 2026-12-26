import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {dwarfLines} from '../src/dwarf.js';
import {binaryMap} from '../src/binary-map.js';

const cf=process.env.CFABRIC;
test('CFabric DWARF tracks file offsets, relocated PCs and included files',{skip:!cf},t=>{
  const cwd=mkdtempSync(join(tmpdir(),'cfide-lines-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  mkdirSync(join(cwd,'lib'));
  writeFileSync(join(cwd,'lib/add.h'),'int add(int a, int b) {\n  return a + b;\n}\n');
  writeFileSync(join(cwd,'main.c'),'#include "lib/add.h"\n\nint main(int argc, char **argv) {\n  return add(argc, 3);\n}\n');
  function compile(target,flags,source='./main.c'){
    execFileSync(cf,['--target='+target,...flags,'-I','.','-o','program',source],{cwd});
    return readFileSync(join(cwd,'program'));
  }
  for(const arch of ['x64','arm64','rv64','i386','ppc32']){
    const bytes=compile(arch+'-linux',['-g','-c']);
    const code=binaryMap(bytes).regions.filter(r=>r.kind==='code');
    const sections=code.map(r=>({paddr:r.start,size:r.end-r.start,perm:'r-x',vaddr:0x8000000+r.start}));
    const lines=dwarfLines(bytes,'main.c',{sections});
    assert.ok(lines,arch);
    const locations=new Set();
    for(const {paddr,vaddr,size} of sections){
      for(let i=0;i<size;i++){
        const row=lines.offset(paddr+i);
        assert.equal(lines.address(vaddr+i),row);
        if(row){
          locations.add(row.path);
          const first=lines.source(row.path,row.line);
          assert.ok(first.offset<=paddr+i);
          assert.equal(lines.offset(first.offset),lines.address(first.addr));
          assert.equal(lines.offset(first.offset).path,row.path);
          assert.equal(lines.offset(first.offset).line,row.line);
        }
      }
    }
    assert.deepEqual(locations,new Set(['lib/add.h','main.c']),arch);
    assert.equal(lines.address(0),undefined);
    assert.equal(lines.offset(0),undefined);
    assert.equal(lines.source('main.c',2),undefined);
    assert.equal(dwarfLines(bytes,'other.c'),undefined);
    assert.equal(dwarfLines(bytes.subarray(0,bytes.length/2),'main.c'),undefined);
  }
  const mac=compile('arm64-macos',['-g','-c'],join(cwd,'main.c'));
  const lines=dwarfLines(mac,'main.c');
  assert.equal(lines.address(0).path,'lib/add.h');
  assert.equal(lines.address(1),lines.address(0));
  assert.equal(lines.address(0x100000000),undefined);
  assert.equal(dwarfLines(compile('x64-linux',['-c']),'main.c'),undefined);
});
