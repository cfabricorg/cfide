// Fixed arguments only. Both the local bridge and the guest use this table.
// For images without a loader, seek past the headers emitted by CFabric.
const images = {
  '8086': ['x86',16], arm64:['arm',64], pdp11:['pdp11',16], 68000:['m68k',32],
  6502:['6502',8,{prg:14,ssd:512,xex:6}], 6809:['m680x',16,{vec:20}],
  z80:['z80',16,{sna:27+0x4000}], cpc:['z80',16,{sna:0x4100,dsk:0xa80}],
  msx2:['z80',16,{dsk:26*512}], saturn:['sh',32,{ss:0x1000,iso:0x1000}]
};
const marker='__CFIDE_SECTION__';
export function r2Args({os,arch,format,name}) {
  const args=['-N','-q','-e','scr.color=0','-e','log.level=0'];
  const ext=name.split('.').at(-1);
  const raw=format==='Raw image'||format==='COM'||(os==='retro'&&!['rom','nes'].includes(ext));
  let setup='aa;s section.0..__text;s section..text;s entry0;s sym.run;s sym._main;s sym.main;s main';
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
  return [...args,'-c',[setup+analyze,'afl','pdf','pdc'].join(';?e '+marker+';')];
}
export function parseR2(output) {
  const [,afl,pdf,pdc]=output.split(marker).map(s=>s.trim());
  const result={};
  if(afl)result.afl=afl;
  if(pdf){result.disassembly=pdf;result.tool='r2';}
  if(pdc)result.pseudo=pdc;
  return result;
}
