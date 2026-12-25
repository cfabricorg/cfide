import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const sha=async stream=>{
  const hash=createHash('sha256');
  for await(const chunk of stream)hash.update(chunk);
  return hash.digest('hex');
};
async function walk(dir,prefix=''){
  const files=[];
  for(const entry of await readdir(join(dir,prefix),{withFileTypes:true})){
    const path=prefix+entry.name;
    if(entry.isDirectory())files.push(...await walk(dir,path+'/'));
    else if(entry.isFile()&&path!=='deployment.json')files.push(path);
  }
  return files.sort();
}
const [mode,location,expected]=process.argv.slice(2);
if(mode==='manifest'){
  const files={};
  for(const path of await walk(location))files[path]=await sha(createReadStream(join(location,path)));
  if(!files['index.html']||!files['toolchain/compiler.json']||!files['toolchain/root.img.gz'])throw Error('Incomplete browser artifact');
  const manifest=JSON.stringify({revision:expected,files})+'\n';
  await writeFile(join(location,'deployment.json'),manifest);
  console.log(createHash('sha256').update(manifest).digest('hex'));
}else if(mode==='verify'){
  const base=new URL(location.endsWith('/')?location:location+'/');
  const get=async path=>{
    const url=new URL(path.split('/').map(encodeURIComponent).join('/'),base);
    url.searchParams.set('build',expected);
    const response=await fetch(url,{headers:{'Accept-Encoding':'identity'},signal:AbortSignal.timeout(90000)});
    if(!response.ok)throw Error(path+': HTTP '+response.status);
    return response;
  };
  let manifest;
  for(let i=0;i<15;i++){
    try{
      const data=await (await get('deployment.json')).text();
      if(createHash('sha256').update(data).digest('hex')!==expected)throw Error('Published manifest is not this deployment');
      manifest=JSON.parse(data);break;
    }catch(error){if(i===14)throw error;await delay(10000);}
  }
  // No second compiler build: compare the published files against the tested artifact.
  for(const [path,digest] of Object.entries(manifest.files)){
    if(await sha((await get(path)).body)!==digest)throw Error('Published file differs: '+path);
  }
  console.log('Verified '+Object.keys(manifest.files).length+' published files for '+manifest.revision);
}else throw Error('Usage: pages-verify.mjs manifest DIR REV | verify URL MANIFEST_SHA256');
