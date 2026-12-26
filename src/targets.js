// One catalogue for the editor, local compiler and generated guest table.
export const platforms = {
  wasm:'WebAssembly', native:'Native', linux:'Linux', windows:'Windows', macos:'macOS',
  ios:'iOS', android:'Android', freebsd:'FreeBSD', netbsd:'NetBSD', openbsd:'OpenBSD',
  dragonfly:'DragonFly BSD', zos:'z/OS', dos:'MS-DOS', bare:'Bare metal',
  retro:'Retro systems', emit:'Other outputs'
};
export const targets = new Map();
function add(os,arch,format,name,args,text=false) {
  const id = [os,arch,format].join('/');
  const runnable=os==='wasm'||(os==='native'&&!args.includes('-c'));
  targets.set(id,{id,os,arch,format,name,args,text,runnable,direct:name===null});
}
add('wasm','wasm32','Module','program.wasm',['--target=wasm']);
add('wasm','wasm32','WASI','program.wasm',['--target=wasm32-wasi']);
add('wasm','wasm32','MicroPython','program.wasm',['--target=wasm','--lang=micropython']);
add('wasm','wasm32','MicroLua','program.wasm',['--target=wasm','--lang=microlua']);
add('native','Host','Executable','program',['--exe']);

// Direct modes execute inside CFabric and produce no file.
add('native','Host','Direct run',null,[]);
add('native','Host','Wren VM',null,['--lang=wrenvm']);
add('native','Host','Native Wren executable','program',['--lang=wren-native','--exe']);
add('native','Host','Native Wren object','program.o',['--lang=wren-native','-c']);

const cpu64 = ['x64','arm64','rv64'];
const x86 = ['i386','i686'];
const cpu32 = [...x86,'arm32','rv32','ppc32','mips32','or1k'];
function hosted(os,arch,exe=true,shared=exe) {
  const triple = '--target='+arch+'-'+os;
  const win = os==='windows';
  if (exe) add(os,arch,'Executable',win?'program.exe':'program',[triple,arch==='s390x'?'--link':'--exe']);
  add(os,arch,'Object',win?'program.obj':'program.o',[triple,'-c']);
  if (shared) add(os,arch,'Shared library',win?'program.dll':os==='macos'?'program.dylib':'program.so',[triple,'-shared']);
}
for (const arch of [...cpu64,...cpu32]) hosted('linux',arch);
hosted('linux','s390x',true,false);
hosted('zos','s390x',true,false);
for (const arch of ['x64','arm64',...x86]) hosted('windows',arch);
for (const arch of ['x64','arm64']) {
  hosted('macos',arch,true,arch==='x64');
  hosted('ios',arch,false);
}
for (const arch of [...cpu64,'arm32','i386']) hosted('android',arch,false);
for (const os of ['freebsd','netbsd','openbsd','dragonfly']) {
  for (const arch of os==='dragonfly'?['x64']:cpu64) hosted(os,arch);
  if (os!=='dragonfly') for (const arch of x86) hosted(os,arch,false);
}
for (const arch of x86) add('dos',arch,'MZ executable','program.exe',['--target='+arch+'-dos']);
for (const ext of ['com','exe']) add('dos','8086',ext.toUpperCase(),'program.'+ext,['--arch=8086']);
for (const arch of [...cpu64,...cpu32,'mipsel','xtensa','sh2','s390x','pdp11','68000']) {
  const raw = ['arm64','pdp11','68000'].includes(arch);
  add('bare',arch,raw?'Raw image':'ELF image',raw?'program.bin':'program.elf',['--arch='+arch,'--bare-metal']);
}
for (const [arch,formats] of Object.entries({
  6502:{prg:'C64',a1:'Apple I',mon:'Apple I monitor',a2:'Apple II',ssd:'BBC Micro',xex:'Atari 800',nes:'NES',bin:'Raw'},
  65816:{sfc:'SNES'},6809:{vec:'Vectrex'},z80:{com:'CP/M',sna:'Spectrum',rom:'MSX'},
  cpc:{sna:'CPC snapshot',dsk:'CPC disk'},msx2:{rom:'MSX2',dsk:'MSX-DOS disk',com:'MSX-DOS COM'},gb:{gb:'Game Boy'},
  ps1:{exe:'PlayStation'},n64:{z64:'Nintendo 64'},genesis:{bin:'Mega Drive'},saturn:{ss:'Saturn ROM',iso:'Saturn CD'}
})) {
  for (const [ext,format] of Object.entries(formats)) {
    const args = ['--arch='+arch];
    if (arch==='n64') args.push('--n64-ipl3=./ipl3.z64');
    add('retro',arch,format,'program.'+ext,args,ext==='mon');
  }
}
add('emit','JVM','Class','CFProgram.class',['--jvm']);
add('emit','LLVM','LLVM IR','program.ll',['--llvm'],true);
add('emit','FPGA','Verilog','program.v',['--verilog'],true);
add('emit','FPGA','MicroPython Verilog','program.v',['--lang=micropython','--verilog'],true);
for (const [gpu,ext] of [['cuda','ptx'],['hip','hip'],['metal','metal']])
  add('emit',gpu,'GPU source','program.'+ext,['--gpu='+gpu],true);

export const switches = ['--wasm-names','-g','--density','--zbb','--gc-functions','--overflow-checks','--stats','--size-report','-fPIC','--syscalls','--grow-buffers','--disasm'];
export function allowed(t) {
  if(t.direct||t.os!=='wasm'&&t.args.some(a=>a.startsWith('--lang=')))return [];
  const flags = ['--stats','--grow-buffers'];
  if (t.os==='wasm'||cpu64.includes(t.arch)||t.os==='native') flags.push('--overflow-checks');
  if (t.os==='wasm') flags.push('--wasm-names');
  if (t.arch!=='s390x' && ['linux','macos','ios','native','freebsd','netbsd','openbsd','dragonfly','android'].includes(t.os)) flags.push('-g');
  if (['x64','rv64','xtensa','i386','i686'].includes(t.arch)) flags.push('--density');
  if (t.arch==='rv64') flags.push('--zbb');
  if (t.os!=='emit') {
    if (!(t.os==='macos' && t.arch==='x64' && t.format==='Executable')) flags.push('--gc-functions');
    flags.push('--size-report','--disasm');
  }
  if (t.format==='Object') flags.push('-fPIC');
  if (t.os==='linux' && t.format==='Executable' && cpu64.includes(t.arch)) flags.push('--syscalls');
  return flags;
}
export function resolveBuild({target,flags,run}) {
  // Preserve the original HTTP API's five target names.
  if (['x64','arm64','rv64'].includes(target)) target='linux/'+target+'/Object';
  if (target==='native'||target==='wasm') target=target==='native'?'native/Host/Executable':'wasm/wasm32/Module';
  const t=targets.get(target);
  if (!t) throw Error('Unsupported target');
  if (run && !t.runnable) throw Error('Cross-compiled outputs cannot run directly');
  if (flags===undefined) flags=t.os==='wasm'?['--wasm-names']:[];
  const options=allowed(t);
  if (!Array.isArray(flags)||flags.length>options.length||flags.some(f=>!options.includes(f))) throw Error('Invalid compiler option');
  const selected=switches.filter(f=>flags.includes(f));
  return {...t,flags:selected,args:[...t.args,...selected],mask:selected.reduce((n,f)=>n|(1<<switches.indexOf(f)),0)};
}

// cfabric#23: the console fast path may emit only the COM payload for a disk.
export function checkArtifact({arch,name},bytes) {
  if(arch==='msx2' && name.endsWith('.dsk') &&
     (bytes.length<512 || bytes.length%512 || bytes[11]!==0 || bytes[12]!==2))
    throw Error('CFabric did not produce an MSX-DOS disk. Select MSX-DOS COM for the raw program (cfabric#23).');
}
