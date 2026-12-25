import {decoder,encoder} from './project.js';

const MAX_FRAME=8*1024*1024;
export function lspLanguage(path){
  if(/\.[ch]$/i.test(path))return 'c';
  if(/\.ts$/i.test(path))return 'typescript';
  return null;
}
export function documentUri(root,path){
  return root.replace(/\/$/,'')+'/'+path.split('/').map(encodeURIComponent).join('/');
}
export function lspRequest(root,path,text,position){
  const uri=documentUri(root,path),textDocument={uri};
  const messages=[
    {id:1,method:'initialize',params:{rootUri:root,capabilities:{}}},
    {method:'initialized',params:{}},
    {method:'textDocument/didOpen',params:{textDocument:{uri,languageId:lspLanguage(path),version:1,text}}},
    {id:2,method:'textDocument/documentSymbol',params:{textDocument}}
  ];
  if(position)messages.push({id:3,method:'textDocument/definition',params:{textDocument,position}},
    {id:4,method:'textDocument/references',params:{textDocument,position,context:{includeDeclaration:true}}});
  messages.push({id:5,method:'shutdown'},{method:'exit'});
  return {uri,bytes:encoder.encode(messages.map(message=>{
    const body=JSON.stringify({jsonrpc:'2.0',...message}),size=encoder.encode(body).length;
    if(size>MAX_FRAME)throw Error('LSP document exceeds 8 MiB');
    return `Content-Length: ${size}\r\n\r\n${body}`;
  }).join(''))};
}
export function parseLsp(bytes,uri,root){
  const messages=[];
  for(let offset=0;offset<bytes.length;){
    let end=offset;
    for(;end+3<bytes.length&&end-offset<1024;end++)if(bytes[end]===13&&bytes[end+1]===10&&bytes[end+2]===13&&bytes[end+3]===10)break;
    const header=decoder.decode(bytes.subarray(offset,end));
    const match=/^Content-Length: (\d+)$/im.exec(header);
    const size=Number(match?.[1]);
    offset=end+4;
    if(!size||size>MAX_FRAME||offset+size>bytes.length)throw Error('Invalid LSP response framing');
    const message=JSON.parse(decoder.decode(bytes.subarray(offset,offset+size)));
    if(message.jsonrpc!=='2.0')throw Error('Invalid LSP response');
    messages.push(message);offset+=size;
  }
  const response=id=>messages.find(m=>m.id===id);
  const capabilities=response(1)?.result?.capabilities;
  if(!capabilities||response(5)?.error||!response(5))throw Error('CFabric language server unavailable');
  const locations=id=>{
    const value=response(id)?.result;
    const list=Array.isArray(value)?value:value?[value]:[];
    return list.flatMap(({uri,range})=>{
      if(typeof uri!=='string'||!uri.startsWith(root.replace(/\/$/,'')+'/')||!range)return [];
      try{return [{path:decodeURIComponent(uri.slice(root.replace(/\/$/,'').length+1)),range}];}catch{return [];}
    });
  };
  const diagnostics=messages.filter(m=>m.method==='textDocument/publishDiagnostics'&&m.params?.uri===uri).at(-1)?.params?.diagnostics;
  return {capabilities,diagnostics:diagnostics??null,symbols:response(2)?.result??[],
    definitions:capabilities.definitionProvider?locations(3):[],references:capabilities.referencesProvider?locations(4):[]};
}
