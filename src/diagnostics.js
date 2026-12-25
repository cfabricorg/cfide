import {decoder,isText} from './project.js';

// Only location-bearing CFabric diagnostics. Do not guess the active file,
// resolve by basename, clamp line/column numbers or infer a column from a caret.
export function compilerDiagnostics(output,files,root=''){
  const diagnostics=[];
  const prefix=root.replace(/\/$/,'')+'/';
  for(const record of String(output).split(/\r?\n/)){
    const match=/^cfabric: (.+?):(\d+):(?:(\d+):)? (.+)$/.exec(record);
    if(!match)continue;
    let [,path,line,column,message]=match;
    if(root&&path.startsWith(prefix))path=path.slice(prefix.length);
    else if(path.startsWith('./'))path=path.slice(2);
    const data=files.get(path);
    if(!data||!isText(path,data))continue;
    line=Number(line);column=column===undefined?null:Number(column);
    const rows=decoder.decode(data).split(/\r\n?|\n/);
    if(!Number.isSafeInteger(line)||line<1||line>rows.length||
       (column!==null&&(!Number.isSafeInteger(column)||column<1||column>rows[line-1].length+1)))continue;
    diagnostics.push({path,line,column,message});
  }
  return diagnostics;
}
