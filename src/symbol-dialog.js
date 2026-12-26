import {referenceEdits,renameChanges} from './references.js';

const $=id=>document.getElementById(id);
const dialog=$('symbol-dialog'),input=$('symbol-name'),error=$('symbol-error'),list=$('symbol-locations');
$('cancel-symbol').onclick=()=>dialog.close();
dialog.onclose=()=>{
  $('symbol-form').onsubmit=null;
  list.replaceChildren();
};
input.oninput=()=>{error.hidden=true;};

export function locationRow(file,line,number,column,length,onClick){
  const row=document.createElement(onClick?'button':'div');
  if(onClick){row.type='button';row.onclick=onClick;}
  const label=document.createElement('span'),code=document.createElement('code'),match=document.createElement('mark');
  label.textContent=file+':'+number+':'+(column+1);
  const left=Math.max(0,column-36),end=column+length;
  match.textContent=line.slice(column,end);
  code.append((left?'…':'')+line.slice(left,column).trimStart(),match,line.slice(end,end+80));
  row.append(label,code);
  return row;
}

export function showReferences({rename,files,path,doc,symbol,info,local,current,navigate,apply,newName}){
  const groups=referenceEdits(files,path,doc,symbol,info.references);
  $('symbol-title').textContent=(rename?'Rename ':'References to ')+symbol.name;
  input.hidden=$('rename-symbol').hidden=!rename;
  input.disabled=!rename;
  input.value=newName||symbol.name;
  error.hidden=true;
  $('cancel-symbol').textContent=rename?'Cancel':'Close';
  list.replaceChildren();
  let count=0;
  for(const [file,{edits}] of groups){
    count+=edits.size;
    for(const {line,location} of edits.values()){
      // Bound the preview, not the set of checked edits.
      if(list.childElementCount>=250)break;
      const {start}=location.range;
      list.append(locationRow(file,line,start.line+1,start.character,symbol.name.length,
        rename?null:()=>{dialog.close();if(current())navigate(location);}));
    }
  }
  $('symbol-summary').textContent=(local?'Current file':'CFLSP')+' · '+count+' reference'+(count===1?'':'s')+
    (groups.size>1?' in '+groups.size+' files':'')+(count>250?' · Showing first 250':'');
  $('symbol-form').onsubmit=event=>{
    event.preventDefault();
    if(!rename)return;
    try{
      if(!current())throw Error('Project changed. Run Rename again.');
      const name=input.value;
      if(name!==symbol.name&&info.conflicts?.(name))throw Error('That name is already in scope');
      const edits=renameChanges(files,path,symbol,groups,name);
      apply(edits);dialog.close();
    }catch(e){error.textContent=e.message;error.hidden=false;input.focus();}
  };
  dialog.showModal();
  list.scrollTop=0;
  if(rename){input.focus();input.select();}
}
