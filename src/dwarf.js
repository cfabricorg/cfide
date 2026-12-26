import {elfLayout} from './binary-map.js';

// CFabric emits DWARF 4. Keep line ranges relative to each text section
// because file offsets, linked PCs and r2's object VAs can all differ.
const decoder=new TextDecoder('utf-8',{fatal:true});
function nameAt(bytes,start,end){
  const stop=bytes.subarray(start,end).indexOf(0);
  if(stop<0)throw Error('Unterminated DWARF string');
  return decoder.decode(bytes.subarray(start,start+stop));
}

function elfDebug(bytes,elf){
  const {wide,le,u16,u32,word,sh,se,sn,sections}=elf;
  if(!sections)return;
  function section(index){
    if(index>=sn)throw Error('Invalid ELF section');
    const p=sh+index*se;
    const start=word(p+(wide?24:16)),size=word(p+(wide?32:20));
    if(start>bytes.length-size)throw Error('Truncated ELF section');
    return {start,size,addr:word(p+(wide?16:12)),link:u32(p+(wide?40:24))};
  }
  const names=section(u16(wide?62:50));
  const texts=new Map();
  let lines,rel,rela;
  for(let i=1;i<sn;i++){
    const at=names.start+u32(sh+i*se);
    const name=nameAt(bytes,at,Math.min(names.start+names.size,at+128));
    if(name==='.text'||name.startsWith('.text.'))texts.set(i,{...section(i),name});
    if(name==='.debug_line')lines=section(i);
    if(name==='.rela.debug_line'||name==='.rel.debug_line'){
      rel=section(i);rela=name==='.rela.debug_line';
    }
  }
  if(!texts.size||!lines)return;
  // In relocatable objects DW_LNE_set_address refers to a text symbol.
  // REL stores the addend in the line table, RELA in the relocation.
  const relocations=new Map();
  if(rel){
    const symbols=section(rel.link),width=wide?8:4,stride=(rela?3:2)*width;
    for(let p=rel.start;p<rel.start+rel.size;p+=stride){
      if(p+stride>rel.start+rel.size)return;
      const symbol=wide?u32(p+(le?12:8)):u32(p+4)>>>8;
      const entry=wide?24:16,s=symbols.start+symbol*entry;
      if(s+entry>symbols.start+symbols.size)return;
      const text=texts.get(u16(s+(wide?6:14)));
      if(!text)return;
      const value=word(s+(wide?8:4));
      relocations.set(word(p),{text,value:value+(rela?word(p+width*2):0)});
    }
  }
  const code=[...texts.values()];
  return {le,lines,texts:code,relocate:(at,pc)=>{
    if(!rel)return [code.find(s=>s.addr<=pc&&pc<s.addr+s.size),pc];
    const base=relocations.get(at);
    if(base==null)throw Error('Missing line relocation');
    return [base.text,base.value+(rela?0:pc)];
  }};
}

function machDebug(bytes){
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u32=p=>v.getUint32(p,true),u64=p=>Number(v.getBigUint64(p,true));
  if(u32(0)!==0xfeedfacf)return;
  let text,lines;
  for(let p=32;p<32+u32(20);p+=u32(p+4)){
    const size=u32(p+4);
    if(size<8||p+size>v.byteLength)return;
    if(u32(p)!==0x19)continue; // LC_SEGMENT_64
    const count=u32(p+64);
    if(72+count*80>size)return;
    for(let i=0;i<count;i++){
      const s=p+72+i*80;
      const name=decoder.decode(bytes.subarray(s,s+16)).split('\0')[0];
      if(name!=='__text'&&name!=='__debug_line')continue;
      const section={name,start:u32(s+48),size:u64(s+40),addr:u64(s+32)};
      if(section.start>bytes.length-section.size)return;
      if(name==='__text')text=section;else lines=section;
    }
  }
  if(text&&lines)return {le:true,texts:[text],lines,relocate:(_,pc)=>[text,pc]};
}

function projectPath(name,root){
  if(!name.startsWith(root))return;
  const parts=[];
  for(const part of name.slice(root.length).split('/')){
    if(part==='.')continue;
    if(!part)return;
    if(part==='..'){if(!parts.pop())return;}
    else parts.push(part);
  }
  return parts.join('/');
}

function readLines(data,{le,relocate},entry){
  const v=new DataView(data.buffer,data.byteOffset,data.byteLength);
  let at=0;
  const byte=()=>v.getUint8(at++);
  function leb(signed=false){
    let n=0;
    for(let scale=1;scale<=2**28;scale*=128){
      const b=byte();n+=(b&127)*scale;
      if(!(b&128))return signed&&(b&64)?n-128*scale:n;
    }
    throw Error('Oversized DWARF operand');
  }
  while(at<data.length){
    const end=at+4+v.getUint32(at,le),program=at+10+v.getUint32(at+6,le);
    if(end>data.length||program>=end||v.getUint16(at+4,le)!==4)return;
    at+=10;
    if(byte()!==1||byte()!==1)return; // minimum instruction length, max ops
    at++; // default_is_stmt
    const base=v.getInt8(at++),range=byte(),special=byte();
    if(!range||special!==13)return;
    at+=special-1;
    if(byte()!==0)return; // CFabric writes complete paths, no directory table.
    const paths=[null];
    let root='';
    while(at<program&&data[at]){
      const name=nameAt(data,at,program).replaceAll('\\','/');
      at=data.indexOf(0,at)+1;
      if(byte()!==0)return;
      leb();leb(); // modification time and length
      if(paths.length===1&&name.endsWith('/'+entry))root=name.slice(0,-entry.length);
      paths.push(projectPath(name,root));
    }
    if(byte()!==0||at!==program||paths[1]!==entry)return;
    let text,pc,file=1,line=1,previous;
    function emit(last=false){
      if(!Number.isSafeInteger(pc)||pc<0||pc>text.size||previous&&pc<previous.start)throw Error('Bad line range');
      if(previous?.path&&previous.line>0&&pc>previous.start)text.rows.push({...previous,end:pc});
      previous=last?null:{start:pc,path:paths[file],line};
    }
    while(at<end){
      const op=byte();
      if(op>=special){
        pc+=Math.floor((op-special)/range);
        line+=base+(op-special)%range;
        emit();
      }else if(op===0){
        const len=leb(),kind=byte();
        if(kind===1&&len===1){ // end_sequence: never extend into a gap or runtime code
          emit(true);pc=undefined;file=line=1;
        }else if(kind===2&&(len===5||len===9)){
          const value=len===5?v.getUint32(at,le):Number(v.getBigUint64(at,le));
          [text,pc]=relocate(at,value);
          if(!text)return;
          pc-=text.addr;at+=len-1;
        }else return;
      }else if(op===1)emit();
      else if(op===2)pc+=leb();
      else if(op===3)line+=leb(true);
      else if(op===4)file=leb();
      else return;
    }
    if(at!==end||pc!==undefined)return;
  }
  return true;
}

export function dwarfLines(bytes,entry,metadata){
  try{
    const elf=elfLayout(bytes);
    const debug=elf?elfDebug(bytes,elf):machDebug(bytes);
    if(!debug)return;
    const {texts,lines}=debug;
    for(const text of texts){
      text.rows=[];
      text.va=metadata?.sections?.find(s=>s.paddr===text.start&&s.size===text.size&&s.perm?.includes('x'))?.vaddr??text.addr;
    }
    if(!readLines(bytes.subarray(lines.start,lines.start+lines.size),debug,entry))return;
    if(!texts.some(t=>t.rows.length))return;
    for(const {rows} of texts){
      rows.sort((a,b)=>a.start-b.start);
      if(rows.some((r,i)=>i&&r.start<rows[i-1].end))return;
    }
    function find(key,pos,section){
      const matches=texts.filter(t=>(!section||t.name===section)&&pos>=t[key]&&pos<t[key]+t.size);
      if(matches.length!==1)return;
      const [text]=matches,rows=text.rows,n=pos-text[key];
      let lo=0,hi=rows.length;
      while(lo<hi){
        const mid=(lo+hi)>>>1;
        if(rows[mid].end<=n)lo=mid+1;else hi=mid;
      }
      const row=rows[lo];
      if(row&&row.start<=n)return row;
    }
    // A line may emit several runs. Follow the first one in file order.
    const files=new Map();
    for(const text of texts)for(const row of text.rows){
      if(!files.has(row.path))files.set(row.path,new Map());
      const byLine=files.get(row.path),offset=text.start+row.start;
      if(!byLine.has(row.line)||byLine.get(row.line).offset>offset){
        byLine.set(row.line,{offset,addr:'0x'+(text.va+row.start).toString(16)});
      }
    }
    return {address:(addr,section)=>find('va',Number(addr),section),offset:pos=>find('start',pos),
      source:(path,line)=>files.get(path)?.get(line)};
  }catch{
    // Missing, unsupported or truncated debug data must not break inspection.
  }
}
