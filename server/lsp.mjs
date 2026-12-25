import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {decodeProject,processRun} from './build.mjs';
import {decoder} from '../src/project.js';
import {lspLanguage,lspRequest,parseLsp} from '../src/lsp.js';

function exchange(exe,args,cwd,bytes,signal){
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{cwd,signal,stdio:['pipe','pipe','ignore']});
    const chunks=[];let size=0,limited=false;
    const timer=setTimeout(()=>{limited=true;child.kill('SIGKILL');},30000);
    child.stdout.on('data',chunk=>{
      if((size+=chunk.length)>8*1024*1024){limited=true;child.kill('SIGKILL');return;}
      chunks.push(chunk);
    });
    child.stdin.on('error',()=>{});
    child.on('error',error=>{clearTimeout(timer);reject(error);});
    child.on('close',code=>{
      clearTimeout(timer);
      if(code!==0||limited)reject(Error(limited?'CFLSP time/output limit exceeded':'CFabric language server unavailable'));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(bytes);
  });
}
export async function analyzeProject(request,{cf='cfabric',cflsp=process.env.CFLSP,signal}={}){
  const {path,position}=request,files=decodeProject(request.files);
  if(!files.has(path)||!lspLanguage(path))throw Error('CFLSP supports C and TypeScript analysis');
  const cwd=await mkdtemp(join(tmpdir(),'cfide-lsp-'));
  try{
    // Probe the trusted compiler before importing any project files. Older
    // releases without the subcommand must not interpret a file named "lsp".
    let exe=cflsp||cf,args=cflsp?[]:['lsp'];
    if(exe.includes('/'))exe=resolve(exe);
    if(!cflsp){
      const help=await processRun(exe,['--help'],{cwd,signal,timeout:5000});
      if(help.code!==0||!/^\s*cfabric lsp\s/m.test(help.output))throw Error('This CFabric does not advertise an LSP subcommand');
    }
    for(const [name,data] of files){const dest=join(cwd,name);await mkdir(dirname(dest),{recursive:true});await writeFile(dest,data);}
    const root=pathToFileURL(cwd).href;
    const {uri,bytes}=lspRequest(root,path,decoder.decode(files.get(path)),position);
    return parseLsp(await exchange(exe,args,cwd,bytes,signal),uri,root);
  }finally{await rm(cwd,{recursive:true,force:true});}
}
