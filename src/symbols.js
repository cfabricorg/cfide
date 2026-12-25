import {syntaxTree} from '@codemirror/language';
import {EditorState} from '@codemirror/state';
import {keymap,showTooltip} from '@codemirror/view';
import {startCompletion} from '@codemirror/autocomplete';
import {cpp} from '@codemirror/lang-cpp';
import {javascript} from '@codemirror/lang-javascript';
import {python} from '@codemirror/lang-python';

export function mode(path){
  if(/\.[jt]sx?$/.test(path))return javascript({typescript:/\.tsx?$/.test(path),jsx:/\.[jt]sx$/.test(path)});
  if(/\.py$/.test(path))return python();
  if(/\.(c|h|cpp|cc|cxx|hpp|v|vala|rs|zig)$/.test(path))return cpp();
  return [];
}

const identifiers=['Identifier','VariableName','VariableDefinition'];
function definition(node){
  const parent=node.parent;
  if(!parent)return null;
  if(parent.name==='FunctionDeclarator')return parent.getChild('ParameterList');
  if(['FunctionDefinition','FunctionDeclaration'].includes(parent.name))return parent.getChild('ParamList');
  return null;
}

function index(state){
  const names=new Map(),functions=new Map();
  syntaxTree(state).iterate({enter(ref){
    if(!identifiers.includes(ref.name))return;
    const label=state.sliceDoc(ref.from,ref.to);
    const params=definition(ref.node);
    if(params&&state.sliceDoc(params.to-1,params.to)===')'){
      const detail=state.sliceDoc(params.from,params.to).replace(/\s+/g,' ');
      functions.set(label,detail);
      names.set(label,{label,type:'function',detail});
    }else if(!names.has(label))names.set(label,{label,type:'variable'});
  }});
  return {names,functions};
}

function signature(state,getIndex){
  const pos=state.selection.main.head;
  let node=syntaxTree(state).resolveInner(pos,-1);
  while(node){
    if(['ArgList','ArgumentList'].includes(node.name)&&node.parent.name==='CallExpression'){
      if(node.to===pos&&node.lastChild?.name===')')return null;
      const name=node.parent.firstChild;
      const label=state.sliceDoc(name.from,name.to);
      const params=getIndex(state).functions.get(label);
      if(params)return {pos:node.from,text:label+params};
    }
    node=node.parent;
  }
  return null;
}

// Use the current incremental parse, including edits that haven't been saved yet.
export function assistance(){
  let tree,symbols;
  function getIndex(state){
    if(tree!==syntaxTree(state)){
      tree=syntaxTree(state);
      symbols=index(state);
    }
    return symbols;
  }
  function complete(context){
    const word=context.matchBefore(/[\w$]+/);
    if(!word&&!context.explicit)return null;
    const node=syntaxTree(context.state).resolveInner(context.pos,-1);
    if(/Comment|String/.test(node.name))return null;
    const options=[...getIndex(context.state).names.values()].filter(o=>o.label!==word?.text);
    return {from:word?.from??context.pos,options,validFor:/^[\w$]*$/};
  }
  return [
    EditorState.languageData.of(()=>[{autocomplete:complete}]),
    keymap.of([{key:'Ctrl-Space',run:startCompletion}]),
    showTooltip.compute(['doc','selection'],state=>{
      const call=signature(state,getIndex);
      if(!call)return null;
      return {pos:call.pos,above:true,create(){
        const dom=document.createElement('code');
        dom.className='signature';
        dom.textContent=call.text;
        return {dom};
      }};
    })
  ];
}

// A syntax-based demo. Only direct calls and named declarations participate.
// Never change member access, literals, comments or unrelated variable uses.
export function renameEdits(path,text,from,to){
  if(!/\.(c|h|cpp|cc|cxx|hpp|[jt]sx?|py)$/.test(path)||!text.includes(from))return [];
  const edits=[];
  let conflict=false;
  mode(path).language.parser.parse(text).iterate({enter(ref){
    if(!identifiers.includes(ref.name))return;
    const label=text.slice(ref.from,ref.to);
    if(label===to)conflict=true;
    if(label!==from)return;
    const node=ref.node,parent=node.parent;
    if(definition(node)||(parent?.name==='CallExpression'&&parent.firstChild.from===node.from))
      edits.push({from:ref.from,to:ref.to,insert:to});
  }});
  if(edits.length&&conflict)throw Error(to+' already exists in '+path);
  return edits;
}
