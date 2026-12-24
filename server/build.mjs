import {spawn} from 'node:child_process';
import {mkdtemp, mkdir, writeFile, readFile, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {performance} from 'node:perf_hooks';
import {validate} from '../src/project.js';
export const targets = new Set(['wasm','native','rv64','x64','arm64']);
const OUTPUT_LIMIT=1024*1024;
export function processRun(exe,args,{cwd,signal,timeout=30000}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{cwd,stdio:['ignore','pipe','pipe'],windowsHide:true,signal});
    const start=performance.now();let bytes=0,output='',limit=false;
    const timer=setTimeout(()=>{limit=true;child.kill('SIGKILL');},timeout);
    function append(chunk){bytes+=chunk.length;if(bytes>OUTPUT_LIMIT){limit=true;child.kill('SIGKILL');return;}output+=chunk.toString();}
    child.stdout.on('data',append);child.stderr.on('data',append);
    child.on('error',e=>{clearTimeout(timer);reject(e);});
    child.on('close',(code,signal)=>{clearTimeout(timer);if(limit)reject(Error('Process time/output limit exceeded'));else resolve({code,signal,output,ms:performance.now()-start});});
  });
}
function decodeProject(entries){
  if(!Array.isArray(entries)||entries.length>1024)throw Error('Invalid project');
  const files=new Map();
  for(const entry of entries){
    if(!Array.isArray(entry)||entry.length!==2||typeof entry[1]!=='string'||! /^[A-Za-z0-9+/]*={0,2}$/.test(entry[1])||entry[1].length%4||files.has(entry[0]))throw Error('Invalid project file');
    files.set(entry[0],Buffer.from(entry[1],'base64'));
  }
  return validate(files);
}
export async function buildProject(request,{cf='cfabric',r2='r2',allowNativeRun=false,signal}={}) {
  const {path,target,run}=request;
  if(!targets.has(target))throw Error('Unsupported target');
  const files=decodeProject(request.files);
  if(!files.has(path)||! /\.(c|h|fab|ts|py|v|vala|rs|zig|s|tforth|lisp|swift|hc|pl)$/i.test(path))throw Error('Select a supported source file');
  if(run&&target!=='wasm'&&target!=='native')throw Error('Object files cannot run directly');
  if(run&&target==='native'&&!allowNativeRun)throw Error('Native execution disabled; restart with --allow-native-run for trusted code');
  const dir=await mkdtemp(join(tmpdir(),'cfide-'));
  try {
    const workspace=join(dir,'project');await mkdir(workspace);
    for(const [name,data] of files){const dest=join(workspace,name);await mkdir(dirname(dest),{recursive:true});await writeFile(dest,data);}
    const name=target==='wasm'?'program.wasm':target==='native'?(process.platform==='win32'?'program.exe':'program'):'program.o';
    const out=join(dir,name),source=join(workspace,path);
    const options=target==='wasm'?['--target=wasm','--wasm-names']:target==='native'?['--exe']:['-c','--arch='+target];
    const compilation=await processRun(cf,[...options,'-I',workspace,'-o',out,source],{cwd:workspace,signal});
    if(compilation.code!==0)throw Object.assign(Error('Compilation failed'),{output:compilation.output});
    if((await stat(out)).size>16*1024*1024)throw Error('Generated file exceeds 16 MiB');
    const binary=(await readFile(out)).toString('base64');
    const result={name,binary,mode:target==='wasm'?'Native compiler → Wasm':target==='native'?'Native compiler / host':'Native compiler → '+target+' object',buildMs:compilation.ms,output:compilation.output};
    if(target!=='wasm'){
      try {
        const flags=['-N','-q','-e','scr.color=0','-e','log.level=0'];
        const analysis=await processRun(r2,[...flags,'-c','aaa; afl; pdf @ main',out],{cwd:workspace,signal,timeout:10000});
        if(!analysis.code&&analysis.output.includes('0x'))result.disassembly=analysis.output;
        const pseudo=await processRun(r2,[...flags,'-c','aaa; pdc @ main',out],{cwd:workspace,signal,timeout:10000});
        if(!pseudo.code&&pseudo.output.includes('{'))result.pseudo=pseudo.output;
      } catch(e){if(signal?.aborted)throw e;}
      if(!result.disassembly)try{
        const asm=await processRun('objdump',['-d',out],{cwd:workspace,signal,timeout:10000});
        const count=asm.output.split('\n').filter(line=>/^\s*[0-9a-f]+:\s+[0-9a-f]{2}\s/i.test(line)).length;
        if(!asm.code&&count){result.disassembly=asm.output;result.instructions=count;}
      }catch(e){if(signal?.aborted)throw e;}
    }
    if(run&&target==='native'){const execution=await processRun(out,[],{cwd:workspace,signal});result.runMs=execution.ms;result.output+=execution.output+`\nProcess exit: ${execution.code??execution.signal}`;}
    return result;
  } finally {await rm(dir,{recursive:true,force:true});}
}
