import {referenceEdits,renameChanges} from './references.js';

const $=id=>document.getElementById(id);
const dialog=$('symbol-dialog'),input=$('symbol-name'),error=$('symbol-error'),list=$('symbol-locations');
$('cancel-symbol').onclick=()=>dialog.close();
dialog.onclose=()=>{
  $('symbol-form').onsubmit=null;
  list.replaceChildren();
};
input.oninput=()=>{error.hidden=true;};

export function showReferences({rename,files,path,doc,symbol,info,local,current,navigate,apply}){
  const groups=referenceEdits(files,path,doc,symbol,info.references);
  $('symbol-title').textContent=(rename?'Rename ':'References to ')+symbol.name;
  input.hidden=$('rename-symbol').hidden=!rename;
  input.disabled=!rename;
  input.value=symbol.name;
  error.hidden=true;
  $('cancel-symbol').textContent=rename?'Cancel':'Close';
  list.replaceChildren();
  let count=0;
  for(const [file,{edits}] of groups){
    count+=edits.size;
    for(const {line,location} of edits.values()){
      // Bound the preview, not the set of checked edits.
      if(list.childElementCount>=250)break;
      const {start,end}=location.range;
      const row=document.createElement(rename?'div':'button');
      if(!rename){
        row.type='button';
        row.onclick=()=>{dialog.close();if(current())navigate(location);};
      }
      const label=document.createElement('span'),code=document.createElement('code'),match=document.createElement('mark');
      label.textContent=file+':'+(start.line+1)+':'+(start.character+1);
      const left=Math.max(0,start.character-36);
      match.textContent=symbol.name;
      code.append((left?'…':'')+line.slice(left,start.character).trimStart(),match,line.slice(end.character,end.character+80));
      row.append(label,code);list.append(row);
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
