import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp, mkdir, open, readFile, writeFile, rm, symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {encoder,decoder} from '../src/project.js';
import {mergeProject,sameProject,encodeChanges,decodeSnapshot,SYNC_DISK,SYNC_HEADER} from '../src/sync.js';

const project=entries=>new Map(Object.entries(entries).map(([p,t])=>[p,encoder.encode(t)]));
test('sync merges additions, deletions and edits without overwriting divergent versions',()=>{
  const base=project({a:'old',b:'old',c:'delete'}),local=project({a:'new',b:'old',l:'editor'}),
        guest=project({a:'old',b:'guest',c:'delete',g:'guest'});
  const expected=project({a:'new',b:'guest',l:'editor',g:'guest'});
  const result=mergeProject(base,local,guest);
  assert.deepEqual(result.conflicts,[]);assert.ok(sameProject(result.merged,expected));
  assert.deepEqual(mergeProject(base,local,project({a:'conflicting',b:'old',c:'changed'})),
    {merged:null,conflicts:['a','c']});
  assert.ok(sameProject(mergeProject(base,local,local).merged,local));
  assert.throws(()=>mergeProject(project({}),project({a:'file'}),project({'a/b':'child'})),/directory/);
  assert.equal(encodeChanges(guest,expected).count,3);
  assert.throws(()=>decodeSnapshot(Uint8Array.of(1),1),/Truncated/);
});

test('native guest sync exchange protocol: pull, push, stale version, conflicts and recovery',{skip:process.platform!=='linux'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'cfide-sync-test-'));let child,disk;
  try{
    const root=join(dir,'project'),image=join(dir,'exchange'),program=join(dir,'sync');
    await mkdir(root);await writeFile(join(root,'a'),'start');await writeFile(join(root,'delete'),'old');
    disk=await open(image,'w+');await disk.truncate(SYNC_DISK);
    const cc=spawnSync(process.env.CC||'cc',['-std=c11','-Wall','-Wextra','-Werror','-DCFIDE_SYNC_TEST','vm/sync.c','-o',program],{encoding:'utf8'});
    assert.equal(cc.status,0,cc.stderr);
    child=spawn(program,[image,root],{stdio:'ignore'});let id=0;
    const wait=async predicate=>{
      const end=Date.now()+10000;
      while(Date.now()<end){
        const header=Buffer.alloc(SYNC_HEADER);await disk.read(header,0,header.length,0);
        if(predicate(header))return header;
        assert.equal(child.exitCode,null,'Daemon exited');await delay(30);
      }
      throw Error('Timed out waiting for sync daemon');
    };
    await wait(h=>h.toString('ascii',0,4)==='CFSR');
    const rpc=async(changes,failed=false)=>{
      const header=Buffer.alloc(SYNC_HEADER);
      header.write(changes?'CFP2':'CFP1');header.writeUInt32LE(++id,4);
      if(changes){header.writeUInt32LE(changes.count,8);await disk.write(changes.bytes,0,changes.bytes.length,SYNC_HEADER);}
      await disk.write(header,0,header.length,0);
      const response=await wait(h=>h.toString('ascii',0,4)==='CFPR'&&h.readUInt32LE(4)===id);
      assert.equal(response.readUInt32LE(8),+failed);
      if(failed)return;
      const payload=Buffer.alloc(response.readUInt32LE(16));await disk.read(payload,0,payload.length,SYNC_HEADER);
      return decodeSnapshot(payload,response.readUInt32LE(12));
    };
    const base=await rpc();assert.ok(sameProject(base,project({a:'start',delete:'old'})));
    const next=project({a:'editor','dir/new':'created'});
    assert.ok(sameProject(await rpc(encodeChanges(base,next)),next));
    assert.equal(await readFile(join(root,'a'),'utf8'),'editor');
    assert.equal(await readFile(join(root,'dir','new'),'utf8'),'created');
    await assert.rejects(readFile(join(root,'delete')),e=>e.code==='ENOENT');
    await writeFile(join(root,'a'),'external');
    await rpc(encodeChanges(next,project({a:'stale','dir/new':'other'})),true);
    assert.equal(await readFile(join(root,'a'),'utf8'),'external');
    assert.equal(await readFile(join(root,'dir','new'),'utf8'),'created');
    await symlink('/etc/passwd',join(root,'link'));await rpc(undefined,true);
    await rm(join(root,'link'));const fresh=await rpc();
    assert.equal(decoder.decode(fresh.get('a')),'external');
    assert.ok(sameProject(await rpc(encodeChanges(fresh,next)),next));
  }finally{
    if(child&&child.exitCode===null&&child.signalCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}
    await disk?.close();await rm(dir,{recursive:true,force:true});
  }
});
