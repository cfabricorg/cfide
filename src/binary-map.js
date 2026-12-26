import {isWasm} from './binary.js';

// All ranges are half-open file offsets. Virtual addresses are kept separately.
export const offsetText=n=>'0x'+n.toString(16);
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const inside=(start,size,limit)=>valid(start)&&valid(size)&&size>0&&start<=limit-size;
const overlaps=(a,b)=>a.start<b.end&&b.start<a.end;

function wasmRegions(bytes,add){
  if(bytes[4]!==1||bytes[5]||bytes[6]||bytes[7])return;
  add(0,8,'header','Wasm header');
  let at=8;
  function leb(end){
    let value=0;
    for(let i=0;i<5&&at<end;i++){
      const b=bytes[at++];value+=(b&127)*2**(7*i);
      if(!(b&128)&&value<=0xffffffff)return value;
    }
    throw Error('Invalid Wasm length');
  }
  try{
    while(at<bytes.length){
      const start=at,id=bytes[at++],size=leb(bytes.length),end=at+size;
      if(end>bytes.length)break;
      add(start,at-start,'header','Wasm section framing');
      const name=['custom','type','import','function','table','memory','global','export','start','element','code','data','data count','tag'][id]||'section '+id;
      add(at,size,'data','Wasm '+name);
      if(id===10){
        const functions=leb(end);
        for(let i=0;i<functions;i++){
          const length=leb(end),bodyEnd=at+length;
          if(bodyEnd>end)throw Error('Invalid Wasm body');
          const groups=leb(bodyEnd);
          for(let j=0;j<groups;j++){
            leb(bodyEnd);
            // Core scalar/vector/reference local types. Do not guess newer
            // multi-byte value types (typed references).
            if(at>=bodyEnd||![0x7f,0x7e,0x7d,0x7c,0x7b,0x70,0x6f].includes(bytes[at++]))throw Error('Unknown local type');
          }
          add(at,bodyEnd-at,'code','Wasm function body');
          at=bodyEnd;
        }
      }
      at=end;
    }
  }catch{/* Leave unsupported/malformed portions unclassified as code. */}
}

function nativeHeaders(bytes,add){
  if(bytes.length<4)return;
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes[0]===0x4d&&bytes[1]===0x5a&&bytes.length>=64){
    const pe=v.getUint32(60,true);
    if(inside(pe,24,bytes.length)&&v.getUint32(pe,true)===0x4550){
      const size=v.getUint16(pe+20,true),sections=v.getUint16(pe+6,true);
      add(0,pe+24+size+40*sections,'header','PE headers');
    }
  }else if([0xfeedface,0xfeedfacf,0xcefaedfe,0xcffaedfe].includes(v.getUint32(0))){
    const magic=v.getUint32(0),le=magic===0xcefaedfe||magic===0xcffaedfe;
    const header=magic===0xfeedfacf||magic===0xcffaedfe?32:28;
    if(bytes.length>=header)add(0,header+v.getUint32(20,le),'header','Mach-O header and load commands');
  }
}
export function elfLayout(bytes){
  if(bytes.length<16||bytes[0]!==0x7f||bytes[1]!==69||bytes[2]!==76||bytes[3]!==70)return;
  const wide=bytes[4]===2,le=bytes[5]===1;
  if(![1,2].includes(bytes[4])||![1,2].includes(bytes[5])||bytes.length<(wide?64:52))return;
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u16=p=>v.getUint16(p,le),u32=p=>v.getUint32(p,le),word=p=>wide?Number(v.getBigUint64(p,le)):u32(p);
  const sh=word(wide?40:32),se=u16(wide?58:46),sn=u16(wide?60:48);
  const sections=se>=(wide?64:40)&&inside(sh,se*sn,bytes.length);
  return {wide,le,u16,u32,word,sh,se,sn,sections};
}
function elfRegions(bytes,add){
  const elf=elfLayout(bytes);
  if(!elf)return false;
  const {wide,u16,u32,word,sh,se,sn,sections}=elf;
  add(0,u16(wide?52:40),'header','ELF header');
  const ph=word(wide?32:28),pe=u16(wide?54:42),pn=u16(wide?56:44);
  if(sections){
    add(sh,se*sn,'header','ELF section headers');
    for(let i=0;i<sn;i++){
      const p=sh+i*se,type=u32(p+4),flags=word(p+8);
      if(!type||type===8)continue; // SHT_NULL / NOBITS have no file data.
      add(word(p+(wide?24:16)),word(p+(wide?32:20)),flags&4?'code':'data','ELF section '+i);
    }
  }
  if(pe>=(wide?56:32)&&inside(ph,pe*pn,bytes.length)){
    add(ph,pe*pn,'header','ELF program headers');
    if(!sections)for(let i=0;i<pn;i++){
      const p=ph+i*pe;
      if(u32(p)!==1)continue;
      const flags=u32(p+(wide?4:24));
      add(word(p+(wide?8:4)),word(p+(wide?32:16)),flags&1?'code':'data','ELF LOAD segment');
    }
  }
  return true;
}

export function binaryMap(bytes,metadata={}){
  const regions=[],maps=[];
  if(!bytes)return {regions,maps,wasm:false};
  const add=(start,size,kind,name)=>{
    if(inside(start,size,bytes.length))regions.push({start,end:start+size,kind,name});
  };
  const wasm=isWasm(bytes);
  if(wasm)wasmRegions(bytes,add);
  else{
    const elf=elfRegions(bytes,add);
    if(!elf)nativeHeaders(bytes,add);
    const sections=metadata.sections||[],segments=metadata.segments||[];
    for(const entries of [sections,segments]){
      for(const s of entries){
        const {paddr,vaddr,size,vsize,perm,name,type}=s;
        if(!inside(paddr,size,bytes.length)||/NOBITS|ZEROFILL/i.test(String(type)))continue;
        const executable=typeof perm==='string'&&perm.includes('x');
        const kind=executable?'code':'data';
        if(!elf&&typeof perm==='string'&&(entries===sections||!sections.length))add(paddr,size,kind,name||'r2 region');
        const length=valid(vsize)?Math.min(size,vsize):size;
        if(executable&&valid(vaddr)&&inside(paddr,length,bytes.length)&&valid(vaddr+length))
          maps.push({start:paddr,end:paddr+length,vaddr});
      }
    }
  }
  // Format headers take precedence over a section or executable load segment.
  regions.sort((a,b)=>({header:0,code:1,data:2}[a.kind]-{header:0,code:1,data:2}[b.kind])||(a.end-a.start)-(b.end-b.start));
  return {regions,maps,wasm};
}

export function regionAt(map,offset){return map.regions.find(r=>r.start<=offset&&offset<r.end);}
export function regionWindow(map,start,end){
  const window=new Array(end-start);
  for(let i=map.regions.length-1;i>=0;i--){
    const r=map.regions[i];
    if(r.start<end&&r.end>start)window.fill(r,Math.max(0,r.start-start),Math.min(end,r.end)-start);
  }
  return window;
}

export function instructionRange(bytes,map,op){
  if(op.type==='data'||op.type==='invalid')return;
  const va=op.addr??op.offset,size=op.size,raw=op.bytes;
  if(!valid(va)||!valid(size)||!size||!valid(va+size)||typeof raw!=='string'||raw.length!==2*size||!/^[a-f0-9]+$/i.test(raw))return;
  const candidates=map.wasm?[va]:map.maps.filter(m=>va>=m.vaddr&&va+size<=m.vaddr+m.end-m.start).map(m=>m.start+va-m.vaddr);
  const mapped=[...new Set(candidates)].filter(start=>{
    if(!inside(start,size,bytes.length))return false;
    const end=start+size,region=regionAt(map,start);
    if(region?.kind!=='code'||end>region.end||map.regions.some(r=>r.kind==='header'&&overlaps(r,{start,end})))return false;
    return true;
  });
  const matches=mapped.filter(start=>{
    for(let i=0;i<size;i++)if(bytes[start+i]!==parseInt(raw.slice(2*i,2*i+2),16))return false;
    return true;
  });
  if(matches.length===1)return {start:matches[0],end:matches[0]+size,addr:offsetText(va)};
  // r2 may analyze relocated bytes. Only trust this if the loader supplied
  // a unique executable mapping and r2 explicitly reports a relocation.
  if(!map.wasm&&!matches.length&&mapped.length===1&&op.reloc===true)
    return {start:mapped[0],end:mapped[0]+size,addr:offsetText(va),relocated:true};
}

export function instructionIndex(result,map){
  const ranges=[];
  if(result?.bytes)for(const view of result.views||[]){
    for(const op of view.ops||[]){
      const range=instructionRange(result.bytes,map,op);
      if(range)ranges.push({...range,view});
    }
  }
  return ranges;
}
export function instructionsAt(ranges,start,end){return ranges.filter(r=>overlaps(r,{start,end}));}
