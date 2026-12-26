// Fixed arguments only. Both the local bridge and the guest use this table.
// For images without a loader, seek past the headers emitted by CFabric.
const images = {
  '8086': ['x86',16], arm64:['arm',64], pdp11:['pdp11',16], 68000:['m68k',32],
  6502:['6502',8,{prg:14,ssd:512,xex:6}], 6809:['m680x',16,{vec:20}],
  z80:['z80',16,{sna:27+0x4000}], cpc:['z80',16,{sna:0x4100,dsk:0xa80}],
  msx2:['z80',16,{dsk:26*512}], saturn:['sh',32,{ss:0x1000,iso:0x1000}]
};
const marker='__CFIDE_SECTION__',opsMarker='__CFIDE_OPS__';
export function r2Args({os,arch,format,name,mainOnly=false}) {
  const args=['-N','-q','-e','scr.color=0','-e','log.level=0'];
  const ext=name.split('.').at(-1);
  const raw=format==='Raw image'||format==='COM'||(os==='retro'&&!['rom','nes'].includes(ext));
  // Large embedded runtimes can exhaust the inspector budget before reaching main.
  let setup=(mainOnly?'':'aa;')+'s section.0..__text;s section..text;s entry0;s sym.run;s sym._main;s sym.main;s main';
  if(raw&&images[arch]){
    const [cpu,bits,offsets]=images[arch];
    args.push('-n','-a',cpu,'-b',String(bits));
    if(arch==='6809')args.push('-e','asm.cpu=6809');
    if(arch==='68000'||arch==='saturn'||arch==='6809')args.push('-e','cfg.bigendian=true');
    setup='e anal.nopskip=false;s '+(offsets?.[ext]||0);
  }
  if(arch==='or1k')args.push('-a','or1k');
  if(os==='wasm')setup='tcc r0 reg (r0,r1,r2);'+setup;
  const analyze=arch==='6809'?';tcc d reg ();af;afc reg':';af';
  // Keep the text views first so a capped optional JSON index cannot
  // discard them. Treat symbol names and comments as text, not HTML.
  const part=';?e '+marker+';';
  const views='(views'+part+'s;pdf'+part+'pdco);.(views) @@f';
  const ops='(ops'+part+'pdfj);.(ops) @@f';
  return [...args,'-c','e scr.utf8=true;'+setup+analyze+part+'s;afl'+part+'iSj'+part+'iSSj;'+views+';?e '+opsMarker+';'+ops];
}
export function address(value){
  return value.toLowerCase().replace(/^0x0+(?=[0-9a-f])/,'0x');
}
export function parseR2(output) {
  const [listing,opText]=output.split(/^__CFIDE_OPS__\r?$/m,2);
  const [,header,sections,segments,...parts]=listing.split(/^__CFIDE_SECTION__\r?$/m);
  if(!header)return {};
  const [seek,...lines]=header.trim().split('\n');
  const names=new Map();
  for(const line of lines){
    const m=line.match(/^(0x[\da-f]+)\s+\d+\s+\d+\s+(.+)$/i);
    if(m)names.set(address(m[1]),m[2]);
  }
  function json(text){try{return JSON.parse(text);}catch{return null;}}
  const metadata={sections:json(sections)||[],segments:json(segments)||[]};
  for(const key of Object.keys(metadata))if(!Array.isArray(metadata[key]))metadata[key]=[];
  const views=[];
  const opViews=new Map();
  for(const part of opText?.split(/^__CFIDE_SECTION__\r?$/m)||[]){
    const data=json(part);
    if(Number.isSafeInteger(data?.addr)&&Array.isArray(data.ops)){
      opViews.set('0x'+data.addr.toString(16),data.ops.map(({addr,offset,size,bytes,type,reloc})=>({addr,offset,size,bytes,type,reloc})));
    }
  }
  for(let i=0;i+1<parts.length;i+=2){
    const [offset,...body]=parts[i].trimEnd().replace(/^\s+/,'').split('\n');
    if(!/^0x[\da-f]+$/i.test(offset)||!body.length)continue;
    const addr=address(offset);
    views.push({addr,ops:opViews.get(addr)||[],name:names.get(addr)||offset,disassembly:body.join('\n'),pseudo:parts[i+1].trimEnd().replace(/^\n/,'')});
  }
  const selected=views.find(v=>v.addr===address(seek))||views[0];
  const afl=lines.join('\n');
  return selected?{tool:'r2',metadata,afl,views,addr:selected.addr,disassembly:selected.disassembly,pseudo:selected.pseudo}:{afl,metadata};
}
