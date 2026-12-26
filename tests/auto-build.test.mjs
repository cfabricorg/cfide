import {test} from 'node:test';
import assert from 'node:assert/strict';
import {autoBuild} from '../src/auto-build.js';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('debounce, serialize builds and ignore a superseded success or failure',async()=>{
  const requests=[],results=[],errors=[];
  let enabled=true;
  const live=autoBuild({
    canStart:()=>enabled,delay:15,
    build:()=>new Promise((resolve,reject)=>requests.push({resolve,reject})),
    complete:value=>results.push(value),failed:error=>errors.push(error)
  });
  live.request();live.request();live.request();
  assert.equal(requests.length,0);
  await sleep(30);
  assert.equal(requests.length,1);
  live.request();live.request();
  await sleep(30);
  assert.equal(requests.length,1);
  requests[0].resolve('old');
  await live.drain();await sleep(30);
  assert.deepEqual(results,[]);
  assert.equal(requests.length,2);
  live.request();
  requests[1].reject(Error('obsolete error'));
  await live.drain();await sleep(30);
  assert.deepEqual(errors,[]);
  assert.equal(requests.length,3);
  requests[2].reject(Error('latest error'));
  await live.drain();
  assert.equal(errors[0].message,'latest error');
  live.request();await sleep(30);
  requests[3].resolve('new');
  await live.drain();
  assert.deepEqual(results,['new']);
  enabled=false;live.request();await sleep(30);
  assert.equal(requests.length,4);
  enabled=true;live.wake();await sleep(30);
  assert.equal(requests.length,5);
  live.cancel();requests[4].resolve('discarded');
  assert.equal(await live.drain(),'discarded');
  assert.deepEqual(results,['new']);
  assert.equal(live.pending,false);
});
