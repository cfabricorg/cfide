import {validate,encoder,MAX_FILES,MAX_BYTES} from './project.js';
const ABSENT=0xffffffff;
export const SYNC_DISK=36*1024*1024, SYNC_HEADER=512;
export function sameBytes(a,b){
  return a===b||!!(a&&b&&a.length===b.length&&a.every((v,i)=>v===b[i]));
}
export function sameProject(a,b){
  return a.size===b.size&&[...a].every(([p,v])=>sameBytes(v,b.get(p)));
}
// Use the last acknowledged common snapshot, including deletions.
export function mergeProject(base,editor,guest){
  const merged=new Map(),conflicts=[];
  for(const path of new Set([...base.keys(),...editor.keys(),...guest.keys()])){
    const a=base.get(path),b=editor.get(path),c=guest.get(path);
    let value;
    if(sameBytes(b,c)||sameBytes(a,c))value=b;
    else if(sameBytes(a,b))value=c;
    else {conflicts.push(path);continue;}
    if(value!==undefined)merged.set(path,value);
  }
  return {merged:conflicts.length?null:validate(merged),conflicts};
}
export function encodeChanges(guest,merged){
  validate(guest);validate(merged);
  const changes=[];let size=0;
  for(const path of new Set([...guest.keys(),...merged.keys()])){
    const old=guest.get(path),data=merged.get(path);
    if(sameBytes(old,data))continue;
    const name=encoder.encode(path);
    if(name.length>240)throw Error('Guest path exceeds 240 UTF-8 bytes: '+path);
    size+=12+name.length+(old?.length||0)+(data?.length||0);
    changes.push({old,data,name});
  }
  if(changes.length>MAX_FILES||size>SYNC_DISK-SYNC_HEADER)throw Error('Too many changes for a single sync');
  const bytes=new Uint8Array(size),view=new DataView(bytes.buffer);let offset=0;
  for(const {old,data,name} of changes){
    view.setUint32(offset,name.length,true);view.setUint32(offset+4,old?.length??ABSENT,true);
    view.setUint32(offset+8,data?.length??ABSENT,true);offset+=12;
    for(const part of [name,old,data])if(part){bytes.set(part,offset);offset+=part.length;}
  }
  return {bytes,count:changes.length};
}
export function decodeSnapshot(bytes,count){
  if(count>MAX_FILES||bytes.length>MAX_BYTES+MAX_FILES*248)throw Error('Invalid guest snapshot size');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),files=new Map();
  const decoder=new TextDecoder('utf-8',{fatal:true});let offset=0;
  for(let i=0;i<count;i++){
    if(offset+8>bytes.length)throw Error('Truncated guest snapshot');
    const n=view.getUint32(offset,true),size=view.getUint32(offset+4,true);offset+=8;
    if(!n||n>240||offset+n+size>bytes.length)throw Error('Invalid guest snapshot entry');
    const path=decoder.decode(bytes.subarray(offset,offset+n));offset+=n;
    if(files.has(path))throw Error('Duplicate guest file: '+path);
    files.set(path,bytes.slice(offset,offset+size));offset+=size;
  }
  if(offset!==bytes.length)throw Error('Unexpected guest snapshot data');
  return validate(files);
}
