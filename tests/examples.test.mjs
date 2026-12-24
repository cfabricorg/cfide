import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {dirname,join,extname} from 'node:path';
import {buildProject} from '../server/build.mjs';
import {example} from '../src/examples.js';
import {defaultFiles} from '../src/project.js';
import {stdio} from '../src/stdio.js';

const cf=process.env.CFABRIC;
const files=defaultFiles();
for(const name of await readdir('examples')){
  const path='examples/'+name;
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
  const results={'area.js':108,'bits.rs':5,'cube.tforth':125,'digits.lua':15,'fib.lisp':55,
    'gcd.fab':21,'power.vala':256,'reverse.go':321,'squares.zig':55,'sum.ts':5050};
  const printed={'celsius.swift':'30','echo.c':'Name? Hello CF','factorial.pl':'720',
    'hello.ts':'Hello from CFabric!','primes.py':'2\n3\n5\n7\n11\n13\n17\n19',
    'main.c':'Sum = 5050','sum.py':'Sum = 5050','Countdown.java':'3\n2\n1','counter.wren':'7',
    'cubes.chpl':'225','digits.php':'15','distance.mojo':'169','double.cpp':'256','energy.m':'10',
    'fibonacci.nim':'55','gcd.adb':'6','hypotenuse.fs':'25','mean.r':'20','odd.f90':'64',
    'pairs.jl':'28','powers.d':'243','product.cs':'120','sequence.bas':'15\n31\n63\n127\n255',
    'sum.pas':'325','volume.odin':'343'};
  for(const [path,data] of files){
    const {name,target,label}=example(path);
    assert.ok(label&&target,path);
    const request={path,files:[[path,Buffer.from(data).toString('base64')]],target:target.id,run:target.direct};
    const result=await buildProject(request,{cf,r2:'missing-cfide-r2',allowNativeRun:true});
    if(target.direct){
      assert.match(result.output,name==='table.hc'?/4 times 7 = 28/:/1, 4, 9, 16/);
      assert.match(result.output,/Process exit: 0/);
      continue;
    }
    const bytes=Buffer.from(result.binary,'base64');
    if(target.text){assert.match(bytes.toString(),/module scale /);continue;}
    if(target.os==='native'){assert.ok(bytes.length>64);continue;}
    if(target.os==='linux'){assert.equal(bytes.readUInt16LE(18),{x64:62,arm64:183,rv64:243}[target.arch]);continue;}
    const input=[67n,70n,10n],env={getchar:()=>input.shift()??-1n};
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
    else if(name in results)assert.equal(Number(rc),results[name],name);
    else assert.equal(text.trim(),printed[name],name);
  }
});
