import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {buildProject} from '../server/build.mjs';

const project=(source,modules={})=>({
  path:'main.lua',target:'native',
  files:Object.entries({'main.lua':source,...modules}).map(([p,s])=>[p,Buffer.from(s).toString('base64')])
});
const options={allowNativeRun:true,r2:'missing-r2'};
const libdir=spawnSync('pkg-config',['--variable=libdir','luajit'],{encoding:'utf8'}).stdout?.trim();
const skip=process.platform==='win32'||!libdir||!existsSync(join(libdir,'libluajit-5.1.a'))||
  spawnSync('luajit',['-v']).status!==0?'LuaJIT native toolchain unavailable':false;

test('Lua run requires native execution permission',async()=>{
  await assert.rejects(buildProject({...project('print(1)'),run:true}),/disabled/);
});
test('native Lua includes modules and works without source or an interpreter on PATH',{skip},async()=>{
  const request=project(`
    local m = require("lib.counter")
    local co = coroutine.create(function() coroutine.yield(m()) end)
    local ok, n = coroutine.resume(co)
    assert(ok and n == 1 and m() == 2 and jit.status())
    assert(arg[1] == (...) and require("ffi").sizeof("char") == 1)
    print(arg[1], #("a\\0b"))
  `,{'lib/counter/init.lua':'local n=0; return function() n=n+1; return n end'});
  const result=await buildProject(request,options);
  assert.equal(result.mode,'LuaJIT / host');
  const dir=await mkdtemp(join(tmpdir(),'lua-test-'));
  try{
    const exe=join(dir,'program');
    await writeFile(exe,Buffer.from(result.binary,'base64'),{mode:0o755});
    const run=spawnSync(exe,['hello'],{cwd:dir,env:{PATH:''},encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    assert.equal(run.stdout,'hello\t3\n');
  }finally{await rm(dir,{recursive:true,force:true});}
});
test('Lua reports syntax errors at build time and runtime errors on run',{skip},async()=>{
  await assert.rejects(buildProject(project('print(1)\nlocal ='),options),e=>{
    assert.equal(e.diagnostics[0].line,2);
    return true;
  });
  const result=await buildProject({...project('error("oops")'),run:true},options);
  assert.equal(result.exit,1);
  assert.match(result.programOutput,/main.lua:1: oops/);
});
test('native hot loop and metamethods match the installed LuaJIT',{skip},async()=>{
  const source=`
    local sum = 0
    for i = 1, 1000000 do sum = sum + i end
    local t = setmetatable({}, {__index = function(_, k) return k * 2 end})
    print(sum, t[21], bit.bxor(27, 3), string.format("%q", "hello"))
    print(require("jit.util").traceinfo(1) ~= nil)
  `;
  const reference=spawnSync('luajit',['-E','-e',source],{encoding:'utf8'});
  assert.equal(reference.status,0,reference.stderr);
  const result=await buildProject({...project(source),run:true},options);
  assert.equal(result.exit,0,result.programOutput);
  assert.equal(result.programOutput,reference.stdout);
});
