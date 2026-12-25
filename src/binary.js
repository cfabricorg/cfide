export function hex(bytes, max = 65536, columns = 16) {
  const lines = [];
  for (let i=0; i<Math.min(max,bytes.length); i+=columns) {
    const row = bytes.subarray(i,Math.min(i+columns,max));
    lines.push('0x'+i.toString(16).padStart(8,'0')+'  '+Array.from(row,b=>b.toString(16).padStart(2,'0')).join(' ').padEnd(3*columns-1)+'  '+Array.from(row,b=>b>=32&&b<127?String.fromCharCode(b):'.').join(''));
  }
  if (bytes.length > max) lines.push('… preview truncated');
  return lines.join('\n');
}
export function isWasm(bytes) { return bytes?.length >= 8 && bytes[0]===0 && bytes[1]===97 && bytes[2]===115 && bytes[3]===109; }
export async function wasmText(bytes) {
  const {default:Wabt} = await import('wabt');
  const wabt = await Wabt();
  const mod = wabt.readWasm(bytes,{readDebugNames:true});
  try { mod.generateNames(); mod.applyNames(); return mod.toText({foldExprs:false,inlineExport:false}); }
  finally {mod.destroy();}
}
