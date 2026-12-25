import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renameEdits} from '../src/symbols.js';

test('rename only direct calls and named functions across languages',()=>{
  for(const [file,text] of [
    ['a.h','int area(int x); int n(){return area(2);} /* area() */'],
    ['a.ts','function area(x:number){return x;} area(2); obj.area(2); "area()";'],
    ['a.py','def area(n):\r\n    return n\r\narea(1) # area()\r\nobj.area(1)']
  ]){
    const changes=renameEdits(file,text,'area','size');
    assert.equal(changes.length,2);
    assert.deepEqual(changes.map(c=>c.from),[text.indexOf('area'),text.indexOf('area',text.indexOf('area')+4)]);
  }
  assert.deepEqual(renameEdits('a.txt','area(4)','area','size'),[]);
  assert.throws(()=>renameEdits('a.c','int size; void area(){}','area','size'),/already exists/);
});
