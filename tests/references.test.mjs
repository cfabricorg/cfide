import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EditorState} from '@codemirror/state';
import {mode} from '../src/symbols.js';
import {symbolAt,localReferences,referenceEdits,renameChanges} from '../src/references.js';
import {decoder,encoder} from '../src/project.js';

function resolve(path,text,word){
  const state=EditorState.create({doc:text,extensions:mode(path)});
  const symbol=symbolAt(state,text.indexOf(word));
  return {state,symbol,...localReferences(state,path,symbol)};
}
test('local references respect C parameter, loop and nested block scopes',()=>{
  const text='int f(int val){ int n=val; /* val */\n for(int val=0;val<n;val++) n+=val;\n { int val=1; n+=val; }\n return val + obj.val; }\nint g(int val){return val;}';
  const {references,definitions,conflicts,state}=resolve('main.c',text,'val');
  assert.deepEqual(references.map(r=>r.range.start.line),[0,0,3]);
  assert.equal(definitions[0].range.start.character,10);
  assert.equal(conflicts('n'),true);
  assert.equal(symbolAt(state,text.indexOf('/* val')+4),null);
  assert.equal(symbolAt(state,text.indexOf('obj.val')+5),null);
});
test('shadowed variables and strings stay out of TS and Python references',()=>{
  const ts=resolve('test.ts','let total=0; function f(total:number){return total;} total++; print("total");','total');
  assert.equal(ts.references.length,2);
  const py=resolve('test.py','def f(total):\n    return total\ndef g(total):\n    return total\n','total');
  assert.equal(py.references.length,2);
});
test('rename validates every location, preserves line endings and rejects invalid names',()=>{
  const path='main.c',text='int main(){return inc(1);}',state=EditorState.create({doc:text,extensions:mode(path)});
  const symbol=symbolAt(state,text.indexOf('inc'));
  const files=new Map([[path,encoder.encode(text)],['f.h',encoder.encode('// 🌿\r\nint inc(int x);\r\n')]]);
  const location=(path,line,character)=>({path,range:{start:{line,character},end:{line,character:character+3}}});
  const ref=location(path,0,symbol.from),def=location('f.h',1,4);
  const edits=refs=>referenceEdits(files,path,state.doc,symbol,refs);
  assert.throws(()=>edits([def]),/selected symbol/);
  assert.throws(()=>edits([ref,location('f.h',1,5)]),/match/);
  assert.throws(()=>edits([ref,location('unknown.h',0,0)]),/outside/);
  const groups=edits([ref,def,ref]);
  for(const name of ['','1name','break','a b','a-b','inc'])assert.throws(()=>renameChanges(files,path,symbol,groups,name));
  const {changes,others}=renameChanges(files,path,symbol,groups,'incr');
  assert.equal(changes.length,1);
  assert.equal(state.update({changes}).state.doc.toString(),'int main(){return incr(1);}');
  assert.equal(decoder.decode(others[0].after),'// 🌿\r\nint incr(int x);\r\n');
  assert.equal(decoder.decode(files.get(path)),text);
});
