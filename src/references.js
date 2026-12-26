import {ensureSyntaxTree,syntaxTree} from '@codemirror/language';
import {decoder,encoder,isText,validate} from './project.js';

const identifier=/^(Identifier|VariableDefinition|VariableName)$/;
export function symbolAt(state,pos){
  const tree=ensureSyntaxTree(state,pos,50)||syntaxTree(state);
  for(const side of [1,-1]){
    const node=tree.resolveInner(pos,side);
    if(identifier.test(node.name))return {from:node.from,to:node.to,name:state.sliceDoc(node.from,node.to)};
  }
  return null;
}

function cDeclaration(node){
  // Follow the declarator, never the initializer or an array subscript.
  while(/^(PointerDeclarator|ArrayDeclarator|InitDeclarator|FunctionDeclarator)$/.test(node.parent?.name)){
    const parent=node.parent;
    if(parent.name!=='PointerDeclarator'&&parent.firstChild.from!==node.from)return false;
    node=parent;
  }
  return /^(Declaration|ParameterDeclaration|FunctionDefinition)$/.test(node.parent?.name);
}

function declaration(node,python){
  const parent=node.parent;
  if(node.name==='Identifier')return cDeclaration(node);
  if(!python)return node.name==='VariableDefinition';
  return parent.name==='ParamList'||(/^(AssignStatement|ForStatement|FunctionDefinition)$/.test(parent.name)
    &&parent.getChild('VariableName')?.from===node.from&&
    (parent.name!=='AssignStatement'||parent.firstChild.from===node.from));
}

function position(doc,offset){
  const line=doc.lineAt(offset);
  return {line:line.number-1,character:offset-line.from};
}

// CFLSP indexes functions but does not currently return local variable uses.
// Resolve syntax nodes to their nearest declaration, including shadowing.
export function localReferences(state,path,symbol){
  const {doc}=state,tree=ensureSyntaxTree(state,doc.length,150);
  if(!tree||!symbol)return null;
  const python=/\.py$/i.test(path);
  const scopes=python?/^(FunctionDefinition|ClassDefinition|LambdaExpression)$/:
    /^(FunctionDefinition|FunctionDeclaration|FunctionExpression|ArrowFunction|MethodDeclaration|CompoundStatement|Block|ForStatement|CatchClause)$/;
  let scope={bindings:new Map()};
  const uses=[];
  tree.iterate({
    enter(ref){
      if(scopes.test(ref.name))scope={parent:scope,bindings:new Map(),kind:ref.name};
      if(!identifier.test(ref.name))return;
      const node=ref.node,name=state.sliceDoc(node.from,node.to);
      let owner=scope;
      if(node.parent.name==='FunctionDeclaration'||node.parent.name==='FunctionDefinition'||
        node.parent.name==='FunctionDeclarator'&&node.parent.parent?.name==='FunctionDefinition')owner=scope.parent;
      if(node.parent.name==='VariableDeclaration'&&node.parent.firstChild.name==='var'){
        while(owner.parent&&!/Function|Method/.test(owner.kind))owner=owner.parent;
      }
      if(declaration(node,python)&&!owner.bindings.has(name))owner.bindings.set(name,node);
      if(name===symbol.name)uses.push({node,scope:owner});
    },
    leave(ref){if(scopes.test(ref.name))scope=scope.parent;}
  });
  function resolve({scope,node},name){
    for(let s=scope;s;s=s.parent){
      const def=s.bindings.get(name);
      if(def&&(node.name!=='Identifier'||def.from<=node.from))return def;
    }
  }
  const hit=uses.find(u=>u.node.from===symbol.from);
  const def=hit&&resolve(hit,symbol.name);
  if(!def)return null;
  const matches=uses.filter(u=>resolve(u,symbol.name)===def);
  const location=node=>({path,range:{start:position(doc,node.from),end:position(doc,node.to)}});
  return {definitions:[location(def)],references:matches.map(u=>location(u.node)),
    conflicts:name=>matches.some(u=>u.scope.bindings.has(name)||resolve(u,name))};
}

const keywords={
  c:'auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while _Bool _Complex _Imaginary',
  js:'await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield',
  py:'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'
};

// Translate every range before allowing an edit. A partial rename, a stale
// position or a location outside the project must leave all files untouched.
export function referenceEdits(files,path,doc,symbol,locations){
  const groups=new Map();
  for(const location of locations){
    const {path:file,range}=location;
    if(!groups.has(file)){
      const bytes=files.get(file);
      if(!bytes||!isText(file,bytes))throw Error('Reference outside project text files');
      const text=file===path?doc.toString():decoder.decode(bytes);
      const lines=text.split(/\r\n?|\n/),starts=[0];
      for(const match of text.matchAll(/\r\n?|\n/g))starts.push(match.index+match[0].length);
      groups.set(file,{lines,starts,text,edits:new Map()});
    }
    const {lines,starts,edits}=groups.get(file),{start,end}=range;
    const line=lines[start.line];
    if(!Number.isInteger(start.line)||line==null||!Number.isInteger(start.character)||start.character<0||
       start.line!==end.line||end.character!==start.character+symbol.name.length||
       line.slice(start.character,end.character)!==symbol.name||/[\w$]/.test(line[start.character-1]||'')||/[\w$]/.test(line[end.character]||''))
      throw Error('Reference does not match '+symbol.name);
    const from=starts[start.line]+start.character;
    edits.set(from,{from,to:from+symbol.name.length,line,location});
  }
  if(!groups.get(path)?.edits.has(symbol.from))throw Error('No reference at the selected symbol');
  return groups;
}

export function renameChanges(files,path,symbol,groups,name){
  const language=/\.py$/i.test(path)?'py':/\.[jt]sx?$/i.test(path)?'js':'c';
  const valid=language==='js'?/^[a-zA-Z_$][\w$]*$/:/^[a-zA-Z_]\w*$/;
  if(!valid.test(name)||keywords[language].split(' ').includes(name))throw Error('Enter a valid identifier');
  if(name===symbol.name)throw Error('Choose a different name');
  const next=new Map(files),others=[];
  let changes;
  for(const [file,{text,edits}] of groups){
    const sorted=[...edits.values()].sort((a,b)=>a.from-b.from);
    let offset=0,updated='';
    for(const {from,to} of sorted){updated+=text.slice(offset,from)+name;offset=to;}
    const bytes=encoder.encode(updated+text.slice(offset));
    next.set(file,bytes);
    if(file===path)changes=sorted.map(({from,to})=>({from,to,insert:name}));
    else others.push({file,before:files.get(file),after:bytes});
  }
  validate(next);
  return {changes,others};
}
