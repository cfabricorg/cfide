import {test} from 'node:test';
import assert from 'node:assert/strict';
import {targets,resolveBuild,allowed,checkArtifact} from '../src/targets.js';
import {buildProject} from '../server/build.mjs';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,statSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const cf=process.env.CFABRIC;
const source='int main(void){return 42;}';
const request={path:'main.c',files:[['main.c',Buffer.from(source).toString('base64')]]};
test('only allow the selected target’s switches and runnable modes',()=>{
  for(const t of targets.values()){
    const target=t.id;
    assert.deepEqual(resolveBuild({target,flags:[]}).args,t.args);
    assert.throws(()=>resolveBuild({target,flags:['--exe']}),/option/);
    if(!t.runnable)assert.throws(()=>resolveBuild({target,run:true}),/cannot run/);
  }
  assert.throws(()=>resolveBuild({target:'linux/x64/Object',flags:['--zbb']}),/option/);
  assert.throws(()=>resolveBuild({target:'windows/rv64/Executable'}),/target/);
  assert.throws(()=>resolveBuild({target:'native',flags:'-g'}),/option/);
});
test('a raw MSX-DOS program must not be offered as a disk image',()=>{
  const com=Uint8Array.of(0x21,0x2a,0,0xc9);
  assert.throws(()=>checkArtifact(targets.get('retro/msx2/MSX-DOS disk'),com),/MSX-DOS COM/);
  checkArtifact(targets.get('retro/msx2/MSX-DOS COM'),com);
});
test('emit each preset with default and combined flags',{skip:!cf},t=>{
  const cwd=mkdtempSync(join(tmpdir(),'cfide-matrix-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  writeFileSync(join(cwd,'main.c'),source);
  writeFileSync(join(cwd,'disk.c'),'int f(int x){return x*6;} int main(void){return f(42);}');
  for(const preset of targets.values()){
    // Language-specific modes are exercised with their corresponding examples.
    if(preset.arch==='n64'||preset.direct||preset.args.some(a=>a.startsWith('--lang=')))continue;
    for(const flags of [undefined,allowed(preset)]){
      const {args,name}=resolveBuild({target:preset.id,flags});
      const path=join(cwd,name);
      rmSync(path,{force:true});
      const input=name.endsWith('.dsk')?'./disk.c':'./main.c';
      const r=spawnSync(cf,[...args,'-I','.','-o',name,input],{cwd,timeout:10000,encoding:'utf8'});
      assert.equal(r.status,0,[preset.id,...args,r.error||r.stderr].join(' '));
      assert.ok(statSync(path).size,preset.id);
      if(name.endsWith('.dsk'))checkArtifact(preset,readFileSync(path));
    }
  }
});
test('downloaded artifacts match the OS, machine, endianness and file type',{skip:!cf},async()=>{
  for(const [target,magic,name] of [
    ['windows/arm64/Executable','4d5a','program.exe'],
    ['windows/x64/Object','6486','program.obj'],
    ['macos/arm64/Object','cffaedfe0c000001','program.o'],
    ['linux/ppc32/Object','7f454c460102','program.o'],
    ['bare/mipsel/ELF image','7f454c460101','program.elf'],
    ['emit/JVM/Class','cafebabe','CFProgram.class']
  ]){
    const r=await buildProject({...request,target},{cf,r2:'missing-cfide-r2'});
    assert.equal(r.name,name);
    assert.ok(Buffer.from(r.binary,'base64').toString('hex').startsWith(magic),target);
  }
  await assert.rejects(buildProject({...request,target:'retro/n64/Nintendo 64'},{cf}),/ipl3/);
});
test('real r2 handles sym.main and stripped PE entry points',{skip:!cf||spawnSync('r2',['-v']).status!==0},async()=>{
  for(const [target,label] of [['linux/rv64/Object','sym.main'],['windows/x64/Executable','entry0'],['macos/arm64/Object','sym._main'],['bare/arm64/Raw image','fcn.'],['retro/6502/C64','fcn.']]){
    const r=await buildProject({...request,target},{cf});
    assert.equal(r.tool,'r2');
    assert.ok(r.afl.includes(label));
    assert.ok(r.disassembly.includes(label));
    assert.match(r.pseudo,/0x[0-9a-f]+ \|/);
    assert.match(r.disassembly,/┌/);
    assert.ok(r.views.some(v=>v.addr===r.addr&&v.name.includes(label)));
  }
});

test('direct execution requires an explicit, authorized run',async()=>{
  const direct={...request,target:'native/Host/Direct run'};
  await assert.rejects(buildProject(direct,{allowNativeRun:true}),/requires Run/);
  await assert.rejects(buildProject({...direct,run:true}),/Native execution disabled/);
});
