import {targets} from './targets.js';

const names={
  c:'C',fab:'Fab',hc:'HolyC',lisp:'Lisp',pl:'MiniPerl',py:'Python',rs:'Rust (MicroRust)',
  s:'Assembly (ARM64)',swift:'Swift',tforth:'Typed Forth',ts:'TypeScript',v:'V',vala:'Vala',
  dyn:'DYNAMO','native.wren':'Native Wren','vm.wren':'Hosted Wren'
};
const microNames={
  adb:'Ada',bas:'BASIC',chpl:'Chapel',cpp:'C++',cs:'C#',d:'D',fs:'Forth',
  f90:'Fortran',go:'Go',java:'Java',js:'JavaScript',jl:'Julia',lua:'Lua',m:'MATLAB',
  mojo:'Mojo',nim:'Nim',odin:'Odin',pas:'Pascal',php:'PHP','micro.py':'Python',r:'R',
  wren:'Wren',zig:'Zig'
};
// Compound suffixes distinguish profiles that share a source extension.
const presets={
  lisp:'linux/x64/Object',tforth:'native/Host/Executable',v:'linux/x64/Object',s:'linux/arm64/Object',dyn:'linux/rv64/Object',
  hc:'native/Host/Direct run','vm.wren':'native/Host/Wren VM',
  'native.wren':'native/Host/Native Wren object','micro.py':'emit/FPGA/MicroPython Verilog'
};
const graphics=['mandelbrot.c','sunset.c','sierpinski.c'];
export function example(path){
  const name=path.split('/').at(-1),ext=name.slice(name.indexOf('.')+1);
  const micro=Object.hasOwn(microNames,ext);
  const label=micro?'Micro'+microNames[ext]:names[ext];
  const target=targets.get((name==='line.c'?'native/Host/Executable':presets[ext])||'wasm/wasm32/Module');
  const interactive=['echo.c','read.c','line.c','stdin.py','stdin.ts'].includes(name);
  const group=interactive?'Interactive':graphics.includes(name)?'Graphics':micro?'Micro languages':'Languages';
  return {path,name,group,label,target,interactive, nativeFallback: ['echo.c','read.c'].includes(name)};
}
