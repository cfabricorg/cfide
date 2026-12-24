import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {buildProject} from '../server/build.mjs';
import {stdio} from '../src/stdio.js';

const cf=process.env.CFABRIC;
test('compile and run the example picker programs',{skip:!cf},async()=>{
  const results={'area.js':108,'bits.rs':5,'cube.tforth':125,'digits.lua':15,'fib.lisp':55,
    'gcd.fab':21,'power.vala':256,'reverse.go':321,'squares.zig':55};
  const printed={'celsius.swift':'30','echo.c':'Name? Hello CF','factorial.pl':'720',
    'hello.ts':'Hello from CFabric!','primes.py':'2\n3\n5\n7\n11\n13\n17\n19'};
  for(const name of await readdir('examples')){
    const path='examples/'+name,source=await readFile(path);
    const target=name.endsWith('.v')?'linux/x64/Object':'wasm';
    const result=await buildProject({path,files:[[path,source.toString('base64')]],target},{cf,r2:'missing-cfide-r2'});
    const bytes=Buffer.from(result.binary,'base64');
    if(target!=='wasm'){assert.equal(bytes.readUInt16LE(18),62);continue;}
    const input=[67n,70n,10n],env={getchar:()=>input.shift()??-1n};
    let text='';
    stdio(env,()=>instance.exports.memory,t=>text+=t);
    const {instance}=await WebAssembly.instantiate(bytes,{env});
    const rc=instance.exports.main();
    if(name in results)assert.equal(Number(rc),results[name],name);
    else assert.equal(text.trim(),printed[name],name);
  }
});
