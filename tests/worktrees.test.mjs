import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Worktrees} from '../mcp/worktrees.mjs';
import {runProcess} from '../mcp/core.mjs';
async function fixture(fn){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'tandem-isolation-')),root=path.join(temp,'repo'),storage=path.join(temp,'isolated');await fs.mkdir(root);
 const git=async args=>{const r=await runProcess('git',args,{cwd:root});assert.equal(r.code,0,r.stderr);return r.stdout;};
 const write=(name,text)=>fs.writeFile(path.join(root,name),text);
 await git(['init']);await write('a','committed\n');await write('remove','delete me');await git(['add','.']);await git(['-c','user.name=Test','-c','user.email=test@example.com','commit','-m','Initial']);
 try{await fn({root,storage,write,git,store:new Worktrees(storage)});}finally{await fs.rm(temp,{recursive:true,force:true});}
}
test('isolated worktree carries staged, unstaged, deleted and untracked files; apply preserves main index and earlier edits',()=>fixture(async({root,storage,write,git,store})=>{
 await write('a','staged\n');await git(['add','a']);await write('a','earlier edit\n');await write('untracked','earlier untracked');await fs.unlink(path.join(root,'remove'));
 await write('.gitignore','ignored/\n');await fs.mkdir(path.join(root,'ignored'));await write('ignored/secret','private');
 await write('binary',Buffer.from([0,1,2]));await write('large',Buffer.alloc(1_100_000,1));
 const index=await fs.readFile(path.join(root,'.git/index')),head=await git(['rev-parse','HEAD']);
 const w=await store.create(root);assert.notEqual(w.path,root);assert.equal(await fs.readFile(path.join(w.path,'a'),'utf8'),'earlier edit\n');
 await assert.rejects(fs.stat(path.join(w.path,'remove')),/ENOENT/);await assert.rejects(fs.stat(path.join(w.path,'ignored')),/ENOENT/);
 await fs.appendFile(path.join(w.path,'a'),'agent\n');await fs.writeFile(path.join(w.path,'new'),'new agent file');await fs.unlink(path.join(w.path,'untracked'));
 assert.equal(await fs.readFile(path.join(root,'a'),'utf8'),'earlier edit\n');
 const review=await store.review(w.id,root);assert.deepEqual(review.files.map(f=>f.path),['a','new','untracked']);
 const restarted=new Worktrees(storage);const applied=await restarted.apply(w.id,root,review.reviewId);assert.equal(applied.status,'applied');
 assert.equal(await fs.readFile(path.join(root,'a'),'utf8'),'earlier edit\nagent\n');await assert.rejects(fs.stat(path.join(root,'untracked')),/ENOENT/);
 assert.deepEqual(await fs.readFile(path.join(root,'.git/index')),index);assert.equal(await git(['rev-parse','HEAD']),head);
 await write('a','later edits');await restarted.apply(w.id,root,review.reviewId);assert.equal(await fs.readFile(path.join(root,'a'),'utf8'),'later edits');
 await assert.rejects(restarted.open(w.id,root),/applied/);await restarted.discard(w.id,root);await assert.rejects(fs.stat(w.path),/ENOENT/);
}));
test('apply skips later edits and symlink parents, retains independent changes, and survives restart',()=>fixture(async({root,write,storage,store})=>{
 await fs.mkdir(path.join(root,'dir'));await write('dir/file','before');const w=await store.create(root);
 await fs.writeFile(path.join(w.path,'a'),'agent');await fs.writeFile(path.join(w.path,'new'),'agent');await fs.writeFile(path.join(w.path,'dir/file'),'agent');
 const review=await store.review(w.id,root);await write('a','later user edit');await fs.rename(path.join(root,'dir'),path.join(root,'moved'));await fs.symlink('moved',path.join(root,'dir'));
 const result=await store.apply(w.id,root,review.reviewId);assert.equal(result.status,'partially_applied');assert.deepEqual(result.results.map(r=>r.status),['conflict','conflict','applied']);
 assert.equal(await fs.readFile(path.join(root,'a'),'utf8'),'later user edit');assert.equal(await fs.readFile(path.join(root,'moved/file'),'utf8'),'before');
 await write('new','later edit to applied file');await new Worktrees(storage).apply(w.id,root,review.reviewId);assert.equal(await fs.readFile(path.join(root,'new'),'utf8'),'later edit to applied file');
}));
test('apply rejects stale review, changed worktree, changed HEAD and wrong workspace',()=>fixture(async({root,store,git})=>{
 const w=await store.create(root);await fs.writeFile(path.join(w.path,'a'),'first');const old=await store.review(w.id,root),review=await store.review(w.id,root);
 await assert.rejects(store.apply(w.id,root,old.reviewId),/latest/);
 await fs.writeFile(path.join(w.path,'a'),'changed after review');await assert.rejects(store.apply(w.id,root,review.reviewId),/after review/);
 const next=await store.review(w.id,root);await assert.rejects(store.apply(w.id,path.dirname(root),next.reviewId),/another workspace/);
 await git(['-c','user.name=Test','-c','user.email=test@example.com','commit','--allow-empty','-m','Moved HEAD']);await assert.rejects(store.apply(w.id,root,next.reviewId),/HEAD changed/);
}));
test('binary changes and newly exposed ignored files cannot silently apply',()=>fixture(async({root,write,store})=>{
 await write('.gitignore','private/\n');await fs.mkdir(path.join(root,'private'));await write('private/secret','keep');const w=await store.create(root);
 await fs.writeFile(path.join(w.path,'binary'),Buffer.from([0,1]));let review=await store.review(w.id,root);await assert.rejects(store.apply(w.id,root,review.reviewId),/cannot be fully reviewed/);
 await fs.unlink(path.join(w.path,'binary'));await fs.writeFile(path.join(w.path,'.gitignore'),'');await fs.mkdir(path.join(w.path,'private'));await fs.writeFile(path.join(w.path,'private/secret'),'overwrite');review=await store.review(w.id,root);
 await assert.rejects(store.apply(w.id,root,review.reviewId),/previously ignored/);assert.equal(await fs.readFile(path.join(root,'private/secret'),'utf8'),'keep');
}));
test('symlink repositories fail isolation without a writable fallback',()=>fixture(async({root,store})=>{
 await fs.symlink('a',path.join(root,'link'));await assert.rejects(store.create(root),/symlinks/);assert.equal(await fs.readFile(path.join(root,'a'),'utf8'),'committed\n');
 await fs.unlink(path.join(root,'link'));const w=await store.create(root);await fs.rename(w.path,w.path+'-moved');await fs.symlink(root,w.path);await assert.rejects(store.open(w.id,root),/replaced/);
}));

test('independent task worktrees combine nonconflicting changes and dependencies inherit the combined result',()=>fixture(async({root,store})=>{
 const build=await store.create(root),a=await store.fork(build.id,root,'a'),b=await store.fork(build.id,root,'b');
 assert.notEqual(a.path,b.path);await fs.writeFile(path.join(a.path,'one'),'A');await fs.writeFile(path.join(b.path,'two'),'B');
 const result=await store.collect(build.id,root,['a','b']);assert.deepEqual(result.conflicts,[]);
 const c=await store.fork(build.id,root,'c');assert.equal(await fs.readFile(path.join(c.path,'one'),'utf8'),'A');assert.equal(await fs.readFile(path.join(c.path,'two'),'utf8'),'B');
 await assert.rejects(fs.stat(path.join(root,'one')),/ENOENT/);
 const review=await store.review(build.id,root);await store.apply(build.id,root,review.reviewId);assert.equal(await fs.readFile(path.join(root,'one'),'utf8'),'A');
 await store.discard(build.id,root);await assert.rejects(fs.stat(a.path),/ENOENT/);await assert.rejects(fs.stat(b.path),/ENOENT/);
}));
test('conflicts persist across restart, block apply and dependent forks, and resolve only reviewed task versions',()=>fixture(async({root,store,storage})=>{
 const build=await store.create(root),a=await store.fork(build.id,root,'a'),b=await store.fork(build.id,root,'b');
 await fs.writeFile(path.join(a.path,'a'),'version A');await fs.writeFile(path.join(b.path,'a'),'version B');
 let result=await store.collect(build.id,root,['a','b']);assert.equal(result.conflicts.length,1);assert.equal(await fs.readFile(path.join(build.path,'a'),'utf8'),'committed\n');
 const restarted=new Worktrees(storage),review=await restarted.review(build.id,root);assert.equal(review.conflicts[0].options.length,2);
 await assert.rejects(restarted.apply(build.id,root,review.reviewId),/Resolve task conflicts/);await assert.rejects(restarted.fork(build.id,root,'c'),/Resolve/);
 await fs.writeFile(path.join(b.path,'a'),'new B');await assert.rejects(restarted.collect(build.id,root,[],{a:'b'}),/versions changed/);
 await restarted.collect(build.id,root,[]);result=await restarted.collect(build.id,root,[],{a:'b'});assert.deepEqual(result.conflicts,[]);
 assert.equal(await fs.readFile(path.join(build.path,'a'),'utf8'),'new B');assert.equal(await fs.readFile(path.join(a.path,'a'),'utf8'),'version A');
 const c=await restarted.fork(build.id,root,'c');assert.equal(await fs.readFile(path.join(c.path,'a'),'utf8'),'new B');
 assert.equal(await fs.readFile(path.join(root,'a'),'utf8'),'committed\n');
}));

test('a task named combined remains distinct from choosing the existing combined version',()=>fixture(async({root,store})=>{
 const build=await store.create(root),a=await store.fork(build.id,root,'combined'),b=await store.fork(build.id,root,'b');
 await fs.writeFile(path.join(a.path,'a'),'named task');await fs.writeFile(path.join(b.path,'a'),'other task');await store.collect(build.id,root,['combined','b']);
 await store.collect(build.id,root,[],{a:'combined'});assert.equal(await fs.readFile(path.join(build.path,'a'),'utf8'),'named task');
}));
