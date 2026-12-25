import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encoder} from '../src/project.js';
import {compilerDiagnostics} from '../src/diagnostics.js';
import {buildProject} from '../server/build.mjs';

const project=new Map([['src/main.c','int main(void) {}'],
  ['inc/common.h','// header\nint x;\n'],['other/common.h','// other\nint y;\n']]
  .map(([path,text])=>[path,encoder.encode(text)]));
test('only exact project locations and real line / column numbers become links',()=>{
  const text=[
    'cfabric: /tmp/work/inc/common.h:2:5: invalid name',
    'cfabric: ./other/common.h:2: error',
    'cfabric: common.h:2: ambiguous',
    'cfabric: line 2: no path',
    'cfabric: /etc/common.h:2: outside',
    'cfabric: inc/common.h:8: missing line',
    'cfabric: inc/common.h:2:99: missing column',
    'cfabric: inc/common.h:0: bad line',
    'cfabric: inc/common.h:2:0: bad column'
  ].join('\n');
  assert.deepEqual(compilerDiagnostics(text,project,'/tmp/work'),[
    {path:'inc/common.h',line:2,column:5,message:'invalid name'},
    {path:'other/common.h',line:2,column:null,message:'error'}
  ]);
});
const cf=process.env.CFABRIC;
test('real compiler location for imported TypeScript, not the entry point',{skip:!cf},async()=>{
  const files=[
    ['main.ts','import { broken } from "./lib/broken";\nconsole.log(broken());\n'],
    ['lib/broken.ts','export function broken(): number {\nreturn missing;\n}\n']
  ].map(([p,s])=>[p,Buffer.from(s).toString('base64')]);
  await assert.rejects(buildProject({path:'main.ts',files,target:'wasm/wasm32/Module'},{cf}),error=>{
    assert.match(error.output,/missing/);
    assert.deepEqual(error.diagnostics.map(({path,line,column})=>({path,line,column})),[
      {path:'lib/broken.ts',line:2,column:null}
    ]);
    return true;
  });
});
test('unlocated C header errors must remain unlinked',{skip:!cf},async()=>{
  const files=[['main.c','#include "inc/broken.h"\nint main(void){return broken();}\n'],
    ['inc/broken.h','// header\nstatic int broken(void){return missing;}\n']]
    .map(([p,s])=>[p,Buffer.from(s).toString('base64')]);
  await assert.rejects(buildProject({path:'main.c',files,target:'wasm/wasm32/Module'},{cf}),error=>{
    assert.match(error.output,/missing/);
    // Older compilers emit only "cfabric: line N". Never link that to main.c.
    assert.ok(error.diagnostics.every(d=>d.path==='inc/broken.h'&&d.line===2));
    return true;
  });
});
