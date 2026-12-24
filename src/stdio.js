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
  env.putchar=c=>{output(Uint8Array.of(Number(c)));return c;};
  env.puts=ptr=>output(encoder.encode(string(ptr)+'\n'));
  env.write=(fd,ptr,len)=>Number(fd)===1||Number(fd)===2?
    output(new Uint8Array(memory().buffer,Number(ptr),Number(len))):-1n;
  env.printf=(ptr,...args)=>{
    let i=0,remaining=left;
    const text=string(ptr).replace(/%(?:\.(\d+))?(?:ll?|z)?([%diuxXcsgf])/g,(token,precision,type)=>{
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
      remaining-=value.length;
      if(remaining<0)throw Error('Program output exceeds 1 MiB');
      return value;
    });
    return output(encoder.encode(text));
  };
}
