import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {mkdtemp, mkdir, writeFile, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, dirname, resolve} from 'node:path';
import {performance} from 'node:perf_hooks';
import {validate,isSource} from '../src/project.js';
import {compilerDiagnostics} from '../src/diagnostics.js';
import {resolveBuild,checkArtifact} from '../src/targets.js';
import {r2Args,parseR2} from '../src/r2.js';
const luaCompiler=fileURLToPath(new URL('../src/frontend/lua/luac-native',import.meta.url));
const OUTPUT_LIMIT=1024*1024;
export function processRun(exe,args,{cwd,signal,timeout=30000,allowPartial=false}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{cwd,stdio:['ignore','pipe','pipe'],windowsHide:true,signal});
    const start=performance.now();let bytes=0,output='',limit=false,partial=false;
    const timer=setTimeout(()=>{limit=true;child.kill('SIGKILL');},timeout);
    function append(chunk){
      if(limit||partial)return;
      const left=OUTPUT_LIMIT-bytes;
      if(chunk.length>left){
        if(allowPartial){output+=chunk.subarray(0,left).toString();partial=true;}
        else limit=true;
        child.kill('SIGKILL');return;
      }
      bytes+=chunk.length;output+=chunk.toString();
    }
    child.stdout.on('data',append);child.stderr.on('data',append);
    child.on('error',e=>{clearTimeout(timer);reject(e);});
    child.on('close',(code,signal)=>{clearTimeout(timer);if(limit)reject(Error('Process time/output limit exceeded'));else resolve({code,signal,output,partial,ms:performance.now()-start});});
  });
}
export function decodeProject(entries){
  if(!Array.isArray(entries)||entries.length>1024)throw Error('Invalid project');
  const files=new Map();
  for(const entry of entries){
    if(!Array.isArray(entry)||entry.length!==2||typeof entry[1]!=='string'||! /^[A-Za-z0-9+/]*={0,2}$/.test(entry[1])||entry[1].length%4||files.has(entry[0]))throw Error('Invalid project file');
    files.set(entry[0],Buffer.from(entry[1],'base64'));
  }
  return validate(files);
}
export async function buildProject(request,{cf='cfabric',r2='r2',allowNativeRun=false,signal}={}) {
  const {path,run}=request;
  if(request.package===true){
    if(!allowNativeRun)throw Error('Package execution requires --allow-native-run for trusted code');
    const files=decodeProject(request.files);
    if(!files.has('cfabric.toml'))throw Error('Missing cfabric.toml');
    const workspace=await mkdtemp(join(tmpdir(),'cfide-pkg-'));
    try{
      for(const [name,data] of files){const dest=join(workspace,name);await mkdir(dirname(dest),{recursive:true});await writeFile(dest,data);}
      const pkg=process.env.CFPKG||(cf.includes('/')?join(dirname(resolve(cf)),'cfpkg'):'cfpkg');
      const r=await processRun(pkg,[run?'run':'build','--cfabric',cf],{cwd:workspace,signal,timeout:120000});
      if(r.code!==0)throw Object.assign(Error('CF Package failed'),{output:r.output});
      return run?{programOutput:r.output,exit:r.code}:{output:r.output};
    }finally{await rm(workspace,{recursive:true,force:true});}
  }
  const {os,arch,format,name:filename,args,flags,text,direct}=resolveBuild(request);
  const files=decodeProject(request.files);
  if(!files.has(path)||!isSource(path))throw Error('Select a supported source file');
  if(arch==='n64'&&!files.has('ipl3.z64'))throw Error('N64 requires ipl3.z64 in the project root');
  if(direct&&!run)throw Error('Direct mode requires Run');
  if(run&&os==='native'&&!allowNativeRun)throw Error('Native execution disabled; restart with --allow-native-run for trusted code');
  const dir=await mkdtemp(join(tmpdir(),'cfide-'));
  try {
    const workspace=join(dir,'project');await mkdir(workspace);
    for(const [name,data] of files){const dest=join(workspace,name);await mkdir(dirname(dest),{recursive:true});await writeFile(dest,data);}
    const source=join(workspace,path);
    if(direct){
      const execution=await processRun(cf,[...args,'-I',workspace,source],{cwd:workspace,signal});
      return {programOutput:execution.output,exit:execution.code??execution.signal,runMs:execution.ms};
    }
    const name=os==='native'&&format==='Executable'&&process.platform==='win32'?'program.exe':filename;
    const out=join(dir,name);
    let compilation;
    if(os==='native'&&format==='Executable'&&/\.lua$/i.test(path)&&!flags.length&&process.platform!=='win32'){
      const modules=[...files.keys()].filter(p=>p!==path&&p.endsWith('.lua'));
      compilation=await processRun(luaCompiler,['-o',out,path,...modules],{cwd:workspace,signal});
    }
    // The launcher reserves EX_CONFIG for unavailable LuaJIT dependencies.
    const lua=compilation && compilation.code!==78;
    if(!lua){
      const warning=compilation?.output||'';
      compilation=await processRun(cf,[...args,'-I',workspace,'-o',out,source],{cwd:workspace,signal});
      if(warning)compilation.output=warning+'Using CFabric MicroLua instead.\n'+compilation.output;
    }
    const diagnostics=compilerDiagnostics(compilation.output,files,workspace);
    if(compilation.code!==0)throw Object.assign(Error('Compilation failed'),{output:compilation.output,diagnostics});
    const {size}=await stat(out);
    if(!size)throw Error('Compiler produced an empty file');
    if(size>16*1024*1024)throw Error('Generated file exceeds 16 MiB');
    const bytes=await readFile(out);
    checkArtifact({arch,name},bytes);
    const binary=bytes.toString('base64');
    const mode=lua?'LuaJIT / host':os==='wasm'?'Native compiler → Wasm':os==='native'?'Native compiler / host':arch+' · '+os+' · '+format;
    const result={name,binary,mode,buildMs:compilation.ms,output:compilation.output,diagnostics};
    if(!text){
      try {
        const analysis=await processRun(r2,[...r2Args({os,arch,format,name,mainOnly:lua}),out],{cwd:workspace,signal,timeout:10000,allowPartial:true});
        if(analysis.code===0||analysis.partial&&analysis.output.includes('\n__CFIDE_OPS__\n'))Object.assign(result,parseR2(analysis.output));
      } catch(e){if(signal?.aborted)throw e;}
      if(os!=='wasm'&&!result.disassembly)try{
        const asm=await processRun('objdump',['-d',out],{cwd:workspace,signal,timeout:10000});
        const count=asm.output.split('\n').filter(line=>/^\s*[0-9a-f]+:\s+[0-9a-f]{2,16}\s/i.test(line)).length;
        if(asm.code===0&&count){result.disassembly=asm.output;result.instructions=count;result.tool='objdump';}
      }catch(e){if(signal?.aborted)throw e;}
    }
    if(run&&os==='native'){const execution=await processRun(out,[],{cwd:workspace,signal});result.runMs=execution.ms;result.programOutput=execution.output;result.exit=execution.code??execution.signal;}
    return result;
  } finally {await rm(dir,{recursive:true,force:true});}
}
