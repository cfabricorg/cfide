import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,extname} from 'node:path';
import {buildProject} from '../server/build.mjs';
import {example} from '../src/examples.js';
import {defaultFiles} from '../src/project.js';
import {stdio,memoryImports} from '../src/stdio.js';

const cf=process.env.CFABRIC;
const files=defaultFiles();
for(const entry of await readdir('examples',{withFileTypes:true})){
  if(!entry.isFile())continue;
  const path='examples/'+entry.name;
  files.set(path,await readFile(path));
}
// CI builds CFabric from source. Check the real registry when updating the pin.
const registry=cf&&join(dirname(cf),'src/frontend/frontend.c');
test('the picker covers every registered CFabric frontend',{skip:!registry||!existsSync(registry)},async()=>{
  const text=await readFile(registry,'utf8');
  const languages=[...text.matchAll(/\[CF_LANG_\w+\]\s*=\s*\{"([^"]+)",\s*\{([^}]*)\}/g)];
  assert.ok(languages.length>=39);
  const choices=[...files.keys()].map(example);
  for(const [,lang,extensions] of languages){
    assert.ok(choices.some(({name,target})=>{
      const flag=target.args.find(arg=>arg.startsWith('--lang='));
      return flag?flag==='--lang='+lang:extensions.includes(JSON.stringify(extname(name)));
    }),lang);
  }
});
test('compile and run the example picker programs',{skip:!cf},async()=>{
  const printed={'area.js':'108','bits.rs':'5','digits.lua':'15','gcd.fab':'21','power.vala':'256',
    'reverse.go':'321','squares.zig':'55','sum.ts':'Sum = 5050','read.c':'Enter text: You typed: CF',
    'celsius.swift':'30','echo.c':'Name? Hello CF','factorial.pl':'720',
    'hello.ts':'Hello from CFabric!','primes.py':'2\n3\n5\n7\n11\n13\n17\n19',
    'main.c':'Sum = 5050','sum.py':'Sum = 5050','Countdown.java':'3\n2\n1','counter.wren':'7',
    'cubes.chpl':'225','digits.php':'15','distance.mojo':'169','double.cpp':'256','energy.m':'10',
    'fibonacci.nim':'55','gcd.adb':'6','hypotenuse.fs':'25','mean.r':'20','odd.f90':'64',
    'pairs.jl':'28','powers.d':'243','product.cs':'120','sequence.bas':'15\n31\n63\n127\n255',
    'sum.pas':'325','volume.odin':'343','stdin.ts':'Enter a letter:\nCharacter code: 67',
    'stdin.py':'Name? Hello CF','fib.lisp':'55','cube.tforth':'125'};
  Object.assign(printed,{'table.hc':'1 times 7 = 7\n2 times 7 = 14\n3 times 7 = 21\n4 times 7 = 28',
    'answer.rb':'42','digits.micro.lua':'15','scale.micro.py':'44','triangle.v':'78',
    'line.c':'Name? Hello CF','multiply.s':''});
  const presets={'list.vm.wren':'native/Host/Wren VM',
    'shared.native.wren':'native/Host/Native Wren executable',
    'scale.micro.py':'wasm/wasm32/MicroPython','digits.micro.lua':'wasm/wasm32/MicroLua'};
  for(const [path,data] of files){
    const {name,target,label,interactive,nativeFallback}=example(path);
    assert.ok(label&&target,path);
    assert.equal(target.id,presets[name]||'wasm/wasm32/Module',path);
    assert.ok(target.runnable,path+' must support Run');
    assert.equal(nativeFallback,interactive,path+' input fallback');
    const request={path,files:[[path,Buffer.from(data).toString('base64')]],target:target.id,run:target.direct};
    if(name==='stdin.ts')request.files.push(['examples/stdio/Stdio.ts',(await readFile('examples/stdio/Stdio.ts')).toString('base64')]);
    const result=await buildProject(request,{cf,r2:'missing-cfide-r2',allowNativeRun:true});
    if(target.direct){
      assert.equal(result.programOutput.trim(),'1, 4, 9, 16',name);
      assert.equal(result.exit,0);
      continue;
    }
    const bytes=Buffer.from(result.binary,'base64');
    if(target.os==='native'){
      const dir=await mkdtemp(join(tmpdir(),'cfide-examples-')),app=join(dir,'program');
      try{
        await writeFile(app,bytes);await chmod(app,0o700);
        const execution=spawnSync(app,[],{encoding:'utf8',timeout:10000});
        assert.equal(execution.status,0,name+': '+execution.stderr);
        assert.equal(execution.stdout.trim(),'42',name);
      }finally{await rm(dir,{recursive:true,force:true});}
      continue;
    }
    const input=[67n,70n,10n],env={getchar:()=>input.shift()??-1n,read:(_fd,ptr,len)=>{
      const data=Uint8Array.from(input.splice(0,Number(len)),Number);
      new Uint8Array(instance.exports.memory.buffer,Number(ptr),data.length).set(data);return BigInt(data.length);
    }};
    if(name==='line.c')Object.assign(env,{
      fflush:()=>0n,fgets:(ptr,count,stream)=>{
        assert.equal(stream,1n);
        const bytes=new Uint8Array(instance.exports.memory.buffer,Number(ptr),Number(count));
        bytes.set([67,70,10,0]);return ptr;
      }
    });
    if(name==='stdin.py')Object.assign(env,{
      fflush:()=>0n,exit:code=>{throw Error('Unexpected exit '+code);}
    });
    let text='',colors=0;
    memoryImports(env,()=>instance.exports.memory);
    env.log10=Math.log10;env.cos=Math.cos;env.pow=Math.pow;
    env.log=Math.log;
    env.sin=Math.sin;
    env.cf_present=(ptr,w,h)=>{
      const pixels=new Uint32Array(instance.exports.memory.buffer,Number(ptr),Number(w*h));
      colors=new Set(pixels).size;
    };
    stdio(env,()=>instance.exports.memory,t=>text+=t);
    const {instance}=await WebAssembly.instantiate(bytes,{env});
    const rc=instance.exports.main();
    if(name==='savings.dyn')assert.match(text,/4\.000\s+146\.410\s+14\.641\s*$/);
    else if(name==='sierpinski.c'){
      assert.match(text,/\x1b\[38;5;39m█/);
      assert.equal(text.match(/█/g).length,81);
    }else if(example(path).group==='Graphics')assert.ok(colors>100,name);
    else assert.equal(text.trim(),printed[name],name);
    assert.equal(Number(rc),name==='multiply.s'?42:0,name+' exit status');
  }
});

test('interactive examples also run without Wasm input suspension',{skip:!cf},async()=>{
  for(const [path,data] of files){
    const {name,nativeFallback}=example(path);
    if(!nativeFallback)continue;
    const source=[[path,Buffer.from(data).toString('base64')]];
    if(name==='stdin.ts')source.push(['examples/stdio/Stdio.ts',(await readFile('examples/stdio/Stdio.ts')).toString('base64')]);
    const result=await buildProject({path,files:source,target:'native'},{cf,r2:'missing-cfide-r2'});
    const dir=await mkdtemp(join(tmpdir(),'cfide-input-')),app=join(dir,'program');
    try{
      await writeFile(app,Buffer.from(result.binary,'base64'),{mode:0o700});
      const run=spawnSync(app,[],{input:'CF\n',encoding:'utf8',timeout:10000});
      assert.equal(run.status,0,name+': '+run.stderr);
      assert.match(run.stdout,name==='stdin.ts'?/Character code: 67/:name==='read.c'?/You typed: CF/:/Hello CF/,name);
      if(name==='line.c'&&process.platform==='linux'){
        const terminal=spawnSync('python3',['tests/interactive-pty.py',app,name],{encoding:'utf8',timeout:15000});
        assert.equal(terminal.status,0,name+': '+terminal.stderr);
      }
    }finally{await rm(dir,{recursive:true,force:true});}
  }
});

test('emit RISC-V Linux objects and executables for the compiled examples',{skip:!cf},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'cfide-riscv-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const output=join(dir,'program');
  for(const [path,data] of files){
    const {name,target}=example(path);
    if(target.direct)continue; // The Wren VM runs source in the guest.
    const lang=target.args.filter(arg=>arg.startsWith('--lang='));
    const source=join(dir,name);
    await writeFile(source,data);
    // Keep the relative module path for the TypeScript input example.
    const input=name==='stdin.ts'?path:source;
    for(const [arch,bits] of [['rv64',2],['rv32',1]]){
      for(const [mode,kind] of [['-c',1],['--exe',2]]){
        const args=['--target='+arch+'-linux',mode,...lang,'-o',output,input];
        const run=spawnSync(cf,args,{encoding:'utf8',timeout:30000,env:{...process.env,PATH:''}});
        assert.equal(run.status,0,args.join(' ')+'\n'+run.stderr);
        const elf=await readFile(output);
        assert.equal(elf.toString('ascii',1,4),'ELF',name);
        assert.equal(elf[4],bits,name);
        assert.equal(elf.readUInt16LE(16),kind,name);
        assert.equal(elf.readUInt16LE(18),243,name);
      }
    }
  }
});
