import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {capture,compare} from '../mcp/review.mjs';
import {runProcess} from '../mcp/core.mjs';
test('run review preserves existing edits and detects edits, additions, deletions and omitted content without touching Git index', async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'tandem-review-'));
 try {
  await runProcess('git',['init'],{cwd:root});
  await fs.writeFile(path.join(root,'existing.txt'),'original\n'); await fs.writeFile(path.join(root,'delete.txt'),'delete me\n');
  await fs.writeFile(path.join(root,'.gitignore'),'ignored.txt\n'); await runProcess('git',['add','.'],{cwd:root});
  const index=await fs.readFile(path.join(root,'.git/index'));
  await fs.writeFile(path.join(root,'existing.txt'),'user edit before run\n');
  await fs.writeFile(path.join(root,'untouched.txt'),'preexisting untracked\n');
  await fs.writeFile(path.join(root,'ignored.txt'),'secret\n');
  const before=await capture(root);
  await fs.writeFile(path.join(root,'existing.txt'),'user edit before run\nagent addition\n');
  await fs.unlink(path.join(root,'delete.txt'));
  await fs.writeFile(path.join(root,'new.txt'),'new file\n');
  await fs.writeFile(path.join(root,'binary.bin'),Buffer.from([0,1,2]));
  await fs.symlink('/etc/hosts',path.join(root,'link'));
  const review=compare(before,await capture(root));
  assert.deepEqual(review.files.map(f=>f.path),['binary.bin','delete.txt','existing.txt','link','new.txt']);
  const edit=review.files.find(f=>f.path==='existing.txt'); assert.match(edit.diff,/\+agent addition/); assert.doesNotMatch(edit.diff,/-original/);
  assert.equal(review.files.find(f=>f.path==='delete.txt').status,'deleted');
  assert.equal(review.files.find(f=>f.path==='binary.bin').omitted,true);
  assert.equal(review.files.find(f=>f.path==='link').omitted,true);
  assert.deepEqual(await fs.readFile(path.join(root,'.git/index')),index);
  assert.equal(await fs.readFile(path.join(root,'untouched.txt'),'utf8'),'preexisting untracked\n');
 } finally {await fs.rm(root,{recursive:true,force:true});}
});
test('non-Git review gives an honest unavailable result',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'tandem-no-git-'));
 try {await assert.rejects(capture(root),/Git repository/);} finally {await fs.rm(root,{recursive:true,force:true});}
});
