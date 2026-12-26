// CFabric passes Wasm arguments directly (including printf's varargs).
export function stdio(env, memory, write) {
  const decoder=new TextDecoder(),encoder=new TextEncoder();
  const limit=1024*1024;
  let left=limit;
  function output(bytes){
    left-=bytes.length;
    if(left<0)throw Error('Program output exceeds 1 MiB');
    write(decoder.decode(bytes,{stream:true}));
    return BigInt(bytes.length);
  }
  function string(ptr){
    const start=Number(ptr),buffer=memory().buffer;
    const bytes=new Uint8Array(buffer,start,Math.min(limit,buffer.byteLength-start));
    const end=bytes.indexOf(0);
    if(end<0)throw Error('Unterminated string');
    return new TextDecoder().decode(bytes.subarray(0,end));
  }
  // CFabric's pinned TS ABI: 56-byte CfTsStringPart (kind, value,
  // length, scratch ASCII); CfTsString literals contain refs, length, UTF-16.
  // Managed strings and dynamic Any require the full native CORE runtime.
  env.__cf_ts_log_parts=(ptr,count)=>{
    const view=new DataView(memory().buffer),parts=[];
    let units=0;
    count=Number(count);
    if(!Number.isSafeInteger(count)||count<0||count>limit/56)throw Error('Invalid TypeScript log parts');
    for(let i=0;i<count;i++){
      const at=Number(ptr)+i*56,kind=view.getBigUint64(at,true);
      let value;
      if(kind===0n){
        const address=Number(view.getBigUint64(at+8,true)),length=Number(view.getBigUint64(address+8,true));
        if(view.getBigUint64(address,true)!==0n||length>limit-units)throw Error('Unsupported or oversized TypeScript string');
        value='';
        for(let j=0;j<length;j++)value+=String.fromCharCode(view.getUint16(address+16+j*2,true));
      }else if(kind===1n)value=String(view.getFloat64(at+8,true));
      else if(kind===2n)value=view.getBigUint64(at+8,true)?'true':'false';
      else throw Error('Unsupported TypeScript log part: '+kind);
      units+=value.length;
      if(units>left)throw Error('Program output exceeds 1 MiB');
      parts.push(value);
    }
    output(encoder.encode(parts.join('')+'\n'));
  };
  env.putchar=c=>{output(Uint8Array.of(Number(c)));return c;};
  env.puts=ptr=>output(encoder.encode(string(ptr)+'\n'));
  env.write=(fd,ptr,len)=>Number(fd)===1||Number(fd)===2?
    output(new Uint8Array(memory().buffer,Number(ptr),Number(len))):-1n;
  env.printf=(ptr,...args)=>{
    let i=0,remaining=left;
    const text=string(ptr).replace(/%(\d+)?(?:\.(\d+))?(?:ll?|z)?([%diuxXcsgf])/g,(token,width,precision,type)=>{
      if(type==='%')return '%';
      const n=args[i++];
      if(n===undefined)throw Error('Missing argument for '+token);
      let value;
      switch(type){
        case 's':value=string(n);break;
        case 'c':value=String.fromCharCode(Number(n));break;
        case 'x':case 'X':case 'u':
          value=BigInt.asUintN(token.includes('l')?64:32,BigInt(n)).toString(type==='u'?10:16);
          if(type==='X')value=value.toUpperCase();
          break;
        case 'f':value=Number(n).toFixed(Number(precision??6));break;
        case 'g':value=String(Number(Number(n).toPrecision(Number(precision??6))));break;
        default:value=String(n);
      }
      if(width){
        if(Number(width)>remaining)throw Error('Program output exceeds 1 MiB');
        value=value.padStart(Number(width));
      }
      remaining-=value.length;
      if(remaining<0)throw Error('Program output exceeds 1 MiB');
      return value;
    });
    return output(encoder.encode(text));
  };
  return ()=>write(decoder.decode());
}

// Keep allocation outside the module's static memory. A fresh instance owns
// its heap, including the free list, for the duration of a single run.
export function memoryImports(env,memory){
  const limit=1024*1024,live=new Map(),available=[];
  let start=0,used=0;
  const bytes=(ptr,length)=>new Uint8Array(memory().buffer,Number(ptr),Number(length));
  env.memcpy=(to,from,len)=>{bytes(to,len).set(bytes(from,len));return to;};
  env.memset=(to,value,len)=>{bytes(to,len).fill(Number(value));return to;};
  env.malloc=size=>{
    if(size<0n||size>BigInt(limit))throw Error('Wasm allocation limit (1 MiB)');
    const length=Math.max(16,Math.ceil(Number(size)/16)*16);
    const index=available.findIndex(block=>block.length>=length);
    if(index>=0){
      const block=available.splice(index,1)[0];
      live.set(block.ptr,block);return block.ptr;
    }
    if(used+length>limit)throw Error('Wasm allocation limit (1 MiB)');
    const mem=memory();
    if(!used)start=mem.buffer.byteLength;
    const ptr=BigInt(start+used),needed=start+used+length-mem.buffer.byteLength;
    if(needed>0)mem.grow(Math.ceil(needed/65536));
    used+=length;
    live.set(ptr,{ptr,length});
    return ptr;
  };
  env.free=ptr=>{
    if(!ptr)return;
    const block=live.get(ptr);
    if(!block)throw Error('Invalid Wasm free');
    live.delete(ptr);available.push(block);
  };
  env.calloc=(count,size)=>{
    if(count<0n||size<0n)throw Error('Invalid Wasm calloc');
    const ptr=env.malloc(count*size);
    return env.memset(ptr,0n,count*size);
  };
}
