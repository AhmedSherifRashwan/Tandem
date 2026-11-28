import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Checkpoints} from '../mcp/checkpoints.mjs';
import {capture} from '../mcp/review.mjs';
import {runProcess} from '../mcp/core.mjs';
async function fixture(fn) {
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'tandem-restore-')), root=path.join(temp,'repo'), storage=path.join(temp,'checkpoints');
 await fs.mkdir(root); await runProcess('git',['init'],{cwd:root});
 const write=(name,text)=>fs.writeFile(path.join(root,name),text);
 try {await fn({temp,root,storage,write,store:new Checkpoints(storage)});} finally {await fs.rm(temp,{recursive:true,force:true});}
}
test('selected restore survives restart, preserves earlier dirty/staged/untracked edits, and leaves unselected files and index alone',()=>fixture(async({root,storage,write,store})=>{
 await write('edit.txt','staged\n'); await write('deleted.txt','pre-run deletion target\n'); await write('leave.txt','before\n');
 await runProcess('git',['add','.'],{cwd:root}); const index=await fs.readFile(path.join(root,'.git/index'));
 await write('edit.txt','earlier unstaged work\n'); await fs.chmod(path.join(root,'edit.txt'),0o755);
 await write('untracked.txt','earlier untracked work\n');
 const id=await store.start(await capture(root));
 await write('edit.txt','earlier unstaged work\nagent work\n'); await fs.chmod(path.join(root,'edit.txt'),0o644);
 await fs.unlink(path.join(root,'deleted.txt')); await write('new.txt','created by run\n'); await write('leave.txt','keep agent work\n'); await write('untracked.txt','changed\n');
 const review=await store.finish(id,await capture(root)); assert.ok(review.files.every(f=>f.restorable));
 const restarted=new Checkpoints(storage);
 const result=await restarted.restore(id,root,['edit.txt','deleted.txt','new.txt','untracked.txt']);
 assert.ok(result.results.every(r=>r.status==='restored'));
 assert.equal(await fs.readFile(path.join(root,'edit.txt'),'utf8'),'earlier unstaged work\n');
 assert.equal((await fs.stat(path.join(root,'edit.txt'))).mode & 0o777,0o755);
 assert.equal(await fs.readFile(path.join(root,'deleted.txt'),'utf8'),'pre-run deletion target\n');
 assert.equal(await fs.readFile(path.join(root,'untracked.txt'),'utf8'),'earlier untracked work\n');
 await assert.rejects(fs.stat(path.join(root,'new.txt')),/ENOENT/);
 assert.equal(await fs.readFile(path.join(root,'leave.txt'),'utf8'),'keep agent work\n');
 assert.deepEqual(await fs.readFile(path.join(root,'.git/index')),index);
 await write('edit.txt','new work after restore');
 await restarted.restore(id,root,['edit.txt']);
 assert.equal(await fs.readFile(path.join(root,'edit.txt'),'utf8'),'new work after restore');
 await restarted.discard(id); await assert.rejects(restarted.read(id),/unavailable/);
}));
test('later edits, recreated deleted files and symlink parents are conflicts, while independent selections restore',()=>fixture(async({root,write,store})=>{
 await write('edit','before'); await write('deleted','before'); await fs.mkdir(path.join(root,'dir')); await write('dir/file','before'); await write('okay','before');
 const id=await store.start(await capture(root));
 await write('edit','agent'); await fs.unlink(path.join(root,'deleted')); await write('dir/file','agent'); await write('okay','agent');
 await store.finish(id,await capture(root));
 await write('edit','later user work'); await write('deleted','user recreated'); await fs.rename(path.join(root,'dir'),path.join(root,'moved')); await fs.symlink('moved',path.join(root,'dir'));
 const result=await store.restore(id,root,['edit','deleted','dir/file','okay']);
 assert.deepEqual(result.results.map(r=>r.status),['conflict','conflict','conflict','restored']);
 assert.equal(await fs.readFile(path.join(root,'edit'),'utf8'),'later user work'); assert.equal(await fs.readFile(path.join(root,'deleted'),'utf8'),'user recreated'); assert.equal(await fs.readFile(path.join(root,'moved/file'),'utf8'),'agent');
}));
test('previously ignored content, binary and invalid UTF8 cannot become removable added files',()=>fixture(async({root,write,store})=>{
 await write('.gitignore','private/\n'); await fs.mkdir(path.join(root,'private')); await write('private/secret','earlier ignored content');
 const id=await store.start(await capture(root));
 await write('.gitignore',''); await write('binary',Buffer.from([0,1])); await write('invalid',Buffer.from([0xff,0xfe]));
 const review=await store.finish(id,await capture(root));
 for(const name of ['private/secret','binary','invalid']) {assert.equal(review.files.find(f=>f.path===name).restorable,false);await assert.rejects(store.restore(id,root,[name]),/not restorable/);}
 assert.equal(await fs.readFile(path.join(root,'private/secret'),'utf8'),'earlier ignored content');
 await assert.rejects(store.restore(id,path.dirname(root),['.gitignore']),/workspace/);
 await assert.rejects(store.restore(id,root,['../escape']),/not restorable/);
 await assert.rejects(store.restore(id,root,['.git/config']),/not restorable/);
 await assert.rejects(store.restore(id,root,['.gitignore','.gitignore']),/distinct/);
}));
