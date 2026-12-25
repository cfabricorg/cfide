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
import {stdio} from '../src/stdio.js';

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
    'stdin.py':'Enter text, then EOF (Ctrl+D):\nYou typed:\nCF'};
  const buildOnly={'fib.lisp':'linux/x64/Object','triangle.v':'linux/x64/Object',
    'multiply.s':'linux/arm64/Object','savings.dyn':'linux/rv64/Object',
    'shared.native.wren':'native/Host/Native Wren object','scale.micro.py':'emit/FPGA/MicroPython Verilog'};
  const direct={'table.hc':'native/Host/Direct run','list.vm.wren':'native/Host/Wren VM'};
  const native={'cube.tforth':'125','line.c':'Name? Hello CF'};
  for(const [path,data] of files){
    const {name,target,label}=example(path);
    assert.ok(label&&target,path);
    const expectedTarget=buildOnly[name]||direct[name]||(name in native?'native/Host/Executable':'wasm/wasm32/Module');
    assert.equal(target.id,expectedTarget,path);
    assert.equal(target.runnable,!(name in buildOnly),path+' run/build classification');
    const request={path,files:[[path,Buffer.from(data).toString('base64')]],target:target.id,run:target.direct};
    if(name==='stdin.ts')request.files.push(['examples/stdio/Stdio.ts',(await readFile('examples/stdio/Stdio.ts')).toString('base64')]);
    const result=await buildProject(request,{cf,r2:'missing-cfide-r2',allowNativeRun:true});
    if(target.direct){
      assert.equal(result.programOutput.trim(),name==='table.hc'?'1 times 7 = 7\n2 times 7 = 14\n3 times 7 = 21\n4 times 7 = 28':'1, 4, 9, 16',name);
      assert.equal(result.exit,0);
      continue;
    }
    const bytes=Buffer.from(result.binary,'base64');
    if(target.text){assert.match(bytes.toString(),/module scale /);continue;}
    if(target.os==='native'){
      assert.ok(bytes.length>64);
      if(target.runnable){
        const dir=await mkdtemp(join(tmpdir(),'cfide-examples-')),app=join(dir,'program');
        try{
          await writeFile(app,bytes);await chmod(app,0o700);
          const execution=spawnSync('sh',['-c',"printf 'CF\\n' | \"$1\"",'sh',app],{encoding:'utf8',timeout:10000});
          assert.equal(execution.status,0,name+': '+execution.stderr);
          assert.equal(execution.stdout.trim(),native[name],name);
          if(example(path).interactive&&process.platform==='linux'){
            const terminal=spawnSync('python3',['tests/interactive-pty.py',app,name],{encoding:'utf8',timeout:15000});
            assert.equal(terminal.status,0,name+': '+terminal.stderr);
          }
        }finally{await rm(dir,{recursive:true,force:true});}
      }
      continue;
    }
    if(target.os==='linux'){assert.equal(bytes.readUInt16LE(18),{x64:62,arm64:183,rv64:243}[target.arch]);continue;}
    const input=[67n,70n,10n],env={getchar:()=>input.shift()??-1n,read:(_fd,ptr,len)=>{
      const data=Uint8Array.from(input.splice(0,Number(len)),Number);
      new Uint8Array(instance.exports.memory.buffer,Number(ptr),data.length).set(data);return BigInt(data.length);
    }};
    if(name==='stdin.py')Object.assign(env,{
      fopen:()=>1n,calloc:()=>{const ptr=instance.exports.memory.buffer.byteLength;instance.exports.memory.grow(1);return BigInt(ptr);},
      fread:(ptr)=>{new Uint8Array(instance.exports.memory.buffer,Number(ptr),3).set([67,70,10]);return 3n;},fclose:()=>0n
    });
    let text='',colors=0;
    env.log=Math.log;
    env.sin=Math.sin;
    env.cf_present=(ptr,w,h)=>{
      const pixels=new Uint32Array(instance.exports.memory.buffer,Number(ptr),Number(w*h));
      colors=new Set(pixels).size;
    };
    stdio(env,()=>instance.exports.memory,t=>text+=t);
    const {instance}=await WebAssembly.instantiate(bytes,{env});
    const rc=instance.exports.main();
    if(name==='sierpinski.c'){
      assert.match(text,/\x1b\[38;5;39m█/);
      assert.equal(text.match(/█/g).length,81);
    }else if(example(path).group==='Graphics')assert.ok(colors>100,name);
    else assert.equal(text.trim(),printed[name],name);
    assert.equal(Number(rc),0,name+' exit status');
  }
});
