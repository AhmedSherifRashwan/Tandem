import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { compare } from './review.mjs';

const hash = (bytes, mode) => createHash('sha256').update(bytes).update(String(mode)).digest('hex');
function validPath(name) {
 return typeof name === 'string' && name.length > 0 && !path.isAbsolute(name) && !name.includes('\0') && name.split('/').every(p => p && !['.','..','.git','.aws','.ssh'].includes(p.toLowerCase()));
}
function eligible(before, after, name) {
 const a = before.entries[name], b = after.entries[name];
 if (!validPath(name) || a?.omitted || b?.omitted) return false;
 if (!a && before.excluded?.some(p => name === p || (p.endsWith('/') && name.startsWith(p)))) return false;
 return [a,b].every(e => !e || (typeof e.text === 'string' && typeof e.mode === 'number' && !(e.mode & 0o7000)));
}
// Check every parent, including internal symlinks: restore never follows symlinks.
async function targetPath(root, name, createParents = false) {
 if (!validPath(name)) throw new Error('Protected or invalid file path.');
 let dir = root;
 for (const part of name.split('/').slice(0,-1)) {
  dir = path.join(dir,part);
  try { const s = await fs.lstat(dir); if (!s.isDirectory() || s.isSymbolicLink()) throw new Error('Parent directory was replaced or is a symlink.'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; if (createParents) await fs.mkdir(dir); }
 }
 return path.join(root,name);
}
async function current(root,name) {
 const target = await targetPath(root,name);
 try {
  const s = await fs.lstat(target);
  if (!s.isFile() || s.isSymbolicLink() || s.size > 1_000_000) throw new Error('File is no longer a supported regular text file.');
  return hash(await fs.readFile(target),s.mode);
 } catch (e) { if(e.code === 'ENOENT') return undefined; throw e; }
}
export class Checkpoints {
 constructor(directory) { this.directory = directory; this.memory = new Map(); this.busy = false; }
 location(id) {
  if (!/^[0-9a-f-]{36}$/.test(id || '')) throw new Error('Invalid checkpoint ID.');
  return path.join(this.directory,id+'.json');
 }
 async writeJson(dest,value) {
  await fs.mkdir(this.directory,{recursive:true,mode:0o700});
  const temp=dest+'.'+randomUUID()+'.tmp';
  try { await fs.writeFile(temp,JSON.stringify(value),{mode:0o600,flag:'wx'}); await fs.rename(temp,dest); }
  finally { await fs.rm(temp,{force:true}); }
 }
 async save(id,value) {
  if (!this.directory) { this.memory.set(id,value); return; }
  await this.writeJson(this.location(id),value);
 }
 async saveReceipts(id,record) {
  if (!this.directory) { this.memory.set(id,record); return; }
  await this.writeJson(this.location(id)+'.restored',record.restored);
 }
 async read(id) {
  if (!this.directory) { const value=this.memory.get(id); if (!value) throw new Error('Checkpoint unavailable. Older runs cannot be restored.'); return value; }
  try {
   const record = JSON.parse(await fs.readFile(this.location(id),'utf8'));
   try { record.restored = JSON.parse(await fs.readFile(this.location(id)+'.restored','utf8')); } catch(e) { if(e.code !== 'ENOENT') throw e; }
   record.restored = Object.assign(Object.create(null),record.restored);
   for(const snapshot of [record.before,record.after]) if(snapshot) snapshot.entries = Object.assign(Object.create(null),snapshot.entries);
   return record;
  }
  catch(e) { if(e.code==='ENOENT') throw new Error('Checkpoint unavailable. Older runs cannot be restored.'); throw e; }
 }
 async start(before) { const id=randomUUID(); await this.save(id,{before,restored:Object.create(null)}); return id; }
 async finish(id,after) {
  const record=await this.read(id);
  if (record.before.root !== after.root) throw new Error('Checkpoint belongs to a different workspace.');
  const review=compare(record.before,after);
  record.after=after;
  review.checkpointId=id;
  for (const f of review.files) f.restorable=eligible(record.before,after,f.path);
  // Retain only changed file contents after review; untouched baseline data is no longer needed.
  const names=new Set(review.files.map(f=>f.path));
  for(const snapshot of [record.before,record.after]) for(const name of Object.keys(snapshot.entries)) if(!names.has(name)) delete snapshot.entries[name];
  record.review=review;
  await this.save(id,record);
  return review;
 }
 async discard(id) { if(this.directory) { await fs.rm(this.location(id),{force:true}); await fs.rm(this.location(id)+'.restored',{force:true}); } else this.memory.delete(id); }
 async restore(id,root,names) {
  if(this.busy) throw new Error('Another restore is running.');
  this.busy=true;
  try {
   const record=await this.read(id);
   root = await fs.realpath(root);
   if(!record.after || record.before.root!==root) throw new Error('Completed checkpoint unavailable for this workspace.');
   if(!Array.isArray(names) || !names.length || names.length>4000 || new Set(names).size!==names.length) throw new Error('Select distinct files to restore.');
   const selected=names.map(name=>{
    const file=record.review.files.find(f=>f.path===name);
    if(!file?.restorable || !eligible(record.before,record.after,name)) throw new Error('Selected file is not restorable.');
    return file;
   });
   const results=[];
   // Each file is independently checked. Conflicting files are skipped, never force-overwritten.
   for(const file of selected) {
    const name=file.path, before=record.before.entries[name], after=record.after.entries[name];
    if(record.restored[name]) {results.push({path:name,status:'restored',restoredAt:record.restored[name]});continue;}
    try {
     const actual=await current(root,name);
     if(actual!==after?.hash) throw new Error('Changed since this run ended. Later edits were left untouched.');
     const target=await targetPath(root,name,Boolean(before));
     if(before) {
      const temp=path.join(path.dirname(target),'.tandem-restore-'+randomUUID());
      try {
       await fs.writeFile(temp,before.text,{flag:'wx',mode:before.mode & 0o777});
       await fs.chmod(temp,before.mode & 0o777);
       if(await current(root,name)!==after?.hash) throw new Error('File changed during restore. Left untouched.');
       await fs.rename(temp,target);
      } finally {await fs.rm(temp,{force:true});}
     } else {
      if(await current(root,name)!==after?.hash) throw new Error('File changed during restore. Left untouched.');
      await fs.unlink(target);
     }
     const restoredAt=new Date().toISOString(); record.restored[name]=restoredAt;
     // The file is already restored even if persisting its receipt fails.
     let warning;
     try { await this.saveReceipts(id,record); } catch(e) { warning = `File restored, but its receipt could not be saved: ${e.message}`; }
     results.push({path:name,status:'restored',restoredAt,error:warning});
    } catch(e) {results.push({path:name,status:'conflict',error:e.message});}
   }
   return {results};
  } finally {this.busy=false;}
 }
}
