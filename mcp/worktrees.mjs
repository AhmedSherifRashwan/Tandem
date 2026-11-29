import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {runProcess,within} from './core.mjs';
import {capture,compare} from './review.mjs';
import {Checkpoints} from './checkpoints.mjs';

const safeName=name=>!path.isAbsolute(name)&&name.split('/').every(p=>p&&!['.','..','.git'].includes(p.toLowerCase()));
export class Worktrees {
 constructor(directory) {this.directory=directory;this.records=new Checkpoints(path.join(directory,'records'));this.applications=new Checkpoints(path.join(directory,'applications'));this.busy=false;}
 async git(root,args) {const r=await runProcess('git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false',...args],{cwd:root,timeout:60000});if(r.code)throw new Error(r.stderr.trim()||'Git worktree operation failed.');return r.stdout.trim();}
 async read(id,root) {const r=await this.records.read(id);if(r.root!==await fs.realpath(root))throw new Error('Worktree belongs to another workspace.');if((await fs.lstat(r.worktree)).isSymbolicLink() || await fs.realpath(r.worktree)===r.root)throw new Error('The isolated worktree was replaced. Refusing to use it.');r.children=Object.assign(Object.create(null),r.children);for(const snapshot of [r.baseline,r.initial,r.after,r.mergeSnapshot,...(r.taskSnapshots||[]).map(s=>s.after)])if(snapshot)snapshot.entries=Object.assign(Object.create(null),snapshot.entries);return r;}
 async create(root) {
  root=await within(root);
  const storageRelative=path.relative(root,path.resolve(this.directory));if(!storageRelative.startsWith('..'+path.sep)&&storageRelative!=='..'&&!path.isAbsolute(storageRelative))throw new Error('The repository cannot contain Tandem’s worktree storage directory.');
  const top=await this.git(root,['rev-parse','--show-toplevel']);
  if(await fs.realpath(top)!==root)throw new Error('Open the Git repository root to use isolated builds.');
  let head;try{head=await this.git(root,['rev-parse','--verify','HEAD']);}catch{throw new Error('Create an initial Git commit before starting an isolated build.');}
  const baseline=await capture(root), id=randomUUID(), worktree=path.join(this.directory,id);
  await fs.mkdir(this.directory,{recursive:true,mode:0o700});
  let created=false;
  try {
   await this.git(root,['worktree','add','--detach','--no-checkout',worktree,head]);created=true;
   await this.git(worktree,['reset','--mixed',head]);
   let budget=512_000_000;
   for(const name of Object.keys(baseline.entries)) {
    if(!safeName(name))throw new Error('Unsupported repository path.');
    const source=await within(root,name), stat=await fs.lstat(path.join(root,name));
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>100_000_000||(budget-=stat.size)<0)throw new Error('Isolation supports regular files up to 100 MB each and 512 MB total; symlinks and submodules require manual setup.');
    const target=path.join(worktree,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.copyFile(source,target);await fs.chmod(target,stat.mode&0o777);
   }
   // Baseline must describe exactly what the agents receive, not a moving source tree.
   const copied=await capture(worktree), current=await capture(root);
   if(compare(baseline,current).files.length || Object.entries(baseline.entries).some(([n,e])=>!e.omitted&&e.hash!==copied.entries[n]?.hash))throw new Error('Workspace changed while preparing isolation. Try again after edits finish.');
   const record={id,root,worktree,head,baseline,initial:copied,status:'ready'};await this.records.save(id,record);return {id,path:worktree,status:'ready'};
  }catch(e){if(created)await this.git(root,['worktree','remove','--force',worktree]).catch(()=>{});throw e;}
 }
 async open(id,root) {const r=await this.read(id,root);if(r.status!=='ready'||r.applyId)throw new Error('This worktree has applied changes. Revise the plan for a new isolated build.');await within(r.worktree);return{id,path:r.worktree,status:r.status};}
 async fork(id,root,taskId) {
  if(!/^[a-zA-Z0-9_-]{1,40}$/.test(taskId || ''))throw new Error('Invalid task ID.');
  const r=await this.read(id,root);if(r.status!=='ready'||r.applyId||r.pending?.length)throw new Error('Resolve combined changes before starting tasks.');
  r.children ||= {};
  if(r.children[taskId])return {...r.children[taskId],taskId};
  const child=await this.create(r.worktree);r.children[taskId]={...child,taskId,integrated:false};await this.records.save(id,r);return r.children[taskId];
 }
 async collect(id,root,taskIds,choices) {
  const r=await this.read(id,root);if(r.status!=='ready'||r.applyId)throw new Error('This build has entered Apply.');
  const ids=[...new Set([...(r.pending || []),...(taskIds || [])])].filter(t=>!r.children?.[t]?.integrated);
  if(ids.some(t=>!r.children?.[t]))throw new Error('Unknown task worktree.');
  r.pending=ids;await this.records.save(id,r);
  const current=await capture(r.worktree), proposals=new Map(), snapshots=[];
  for(const taskId of ids){
   const child=await this.read(r.children[taskId].id,r.worktree),after=await capture(child.worktree);snapshots.push({taskId,after});
   for(const f of compare(child.initial,after).files){
    const list=proposals.get(f.path)||[];list.push({taskId,before:child.initial.entries[f.path],after:after.entries[f.path],diff:f.diff,omitted:f.omitted});proposals.set(f.path,list);
   }
  }
  const conflicts=[],desired={...current,entries:{...current.entries}};
  for(const [name,items] of proposals){
   if(!current.entries[name] && current.excluded.some(p=>name===p || (p.endsWith('/') && name.startsWith(p))))throw new Error('Previously ignored combined files require manual reconciliation.');
   const same=items.every(x=>x.after?.hash===items[0].after?.hash);
   const matches=items.every(x=>current.entries[name]?.hash===x.before?.hash || current.entries[name]?.hash===x.after?.hash);
   const unsupported=items.some(x=>x.omitted);
   const conflicting=!same||!matches||unsupported;
   const selected=choices && Object.hasOwn(choices,name) ? choices[name] : undefined;
   if(conflicting && (unsupported || !selected || (selected!=='@combined'&&!items.some(x=>x.taskId===selected)))){
    conflicts.push({path:name,unsupported,options:items.map(x=>({taskId:x.taskId,diff:x.diff,deleted:!x.after})),reason:unsupported?'Unsupported content needs manual reconciliation.':'Tasks produced different versions of this file.'});continue;
   }
   const entry=selected==='@combined'?current.entries[name]:(items.find(x=>x.taskId===selected)||items[0]).after;
   if(entry)desired.entries[name]=entry;else delete desired.entries[name];
  }
  if(conflicts.length){r.conflicts=conflicts;r.mergeSnapshot=current;r.taskSnapshots=snapshots;await this.records.save(id,r);return{conflicts};}
  // A resolution must refer to the exact versions shown in the last conflict review.
  if(choices){
   if(!r.mergeSnapshot || compare(r.mergeSnapshot,current).files.length || snapshots.some(x=>{const old=r.taskSnapshots?.find(t=>t.taskId===x.taskId);return !old||compare(old.after,x.after).files.length;}))throw new Error('Conflict versions changed. Refresh the conflict review.');
  }
  const checkpoint=await this.applications.start(desired);
  try{
   const reverse=await this.applications.finish(checkpoint,current);
   if(reverse.files.some(f=>!f.restorable))throw new Error('Unsupported task changes require manual reconciliation.');
   if(reverse.files.length){const result=await this.applications.restore(checkpoint,r.worktree,reverse.files.map(f=>f.path));if(result.results.some(f=>f.status!=='restored'))throw new Error('Combined files changed during integration. Refresh the review.');}
  }finally{await this.applications.discard(checkpoint);}
  for(const taskId of ids)r.children[taskId].integrated=true;
  r.pending=[];r.conflicts=[];delete r.mergeSnapshot;delete r.taskSnapshots;delete r.reviewId;
  await this.records.save(id,r);return{conflicts:[],integrated:Object.values(r.children || {}).filter(c=>c.integrated).map(c=>c.taskId)};
 }
 async review(id,root) {
  const r=await this.read(id,root);if(r.status!=='ready'||r.applyId)throw new Error('This attempt has already been applied.');
  const after=await capture(r.worktree),review=compare(r.initial,after);
  const reviewId=randomUUID();
  r.reviewId=reviewId;r.after=after;r.review=review;await this.records.save(id,r);
  return {...review,conflicts:r.conflicts || [],pendingTasks:r.pending || [],unintegratedTasks:Object.values(r.children || {}).filter(c=>!c.integrated).map(c=>c.taskId),root:r.worktree,worktreeId:id,reviewId,note:'Combined changes from completed, integrated tasks. Unfinished tasks remain in their own worktrees and are excluded. Task tests do not verify the combined result. Applying copies reviewed text changes into the original workspace only when its files still match the starting state. Git staging is unchanged. Ignored files are excluded.'};
 }
 async apply(id,root,reviewId) {
  if(this.busy)throw new Error('Another worktree operation is running.');this.busy=true;
  try {
   const r=await this.read(id,root);
   if(r.pending?.length)throw new Error('Resolve task conflicts before applying.');
   if(!r.reviewId||r.reviewId!==reviewId)throw new Error('Review the latest isolated changes before applying.');
   if(r.status==='applied')return{status:r.status,results:r.results};
   if(await this.git(r.root,['rev-parse','HEAD'])!==r.head)throw new Error('The workspace HEAD changed. Review and reconcile this worktree manually.');
   const now=await capture(r.worktree);
   if(compare(r.after,now).files.length)throw new Error('The isolated files changed after review. Refresh the review before applying.');
   if(r.review.files.some(f=>f.omitted)||r.review.truncated)throw new Error('Some changed files cannot be fully reviewed. Apply binary, large or unsupported changes manually.');
   if(!r.applyId) {
    const desired={...r.baseline,entries:{...r.baseline.entries}};
    for(const f of r.review.files){if(r.after.entries[f.path])desired.entries[f.path]=r.after.entries[f.path];else delete desired.entries[f.path];}
    r.applyId=await this.applications.start(desired);
    const reverse=await this.applications.finish(r.applyId,r.baseline);
    if(reverse.files.some(f=>!f.restorable) || r.review.files.some(f=>!r.baseline.entries[f.path]&&r.baseline.excluded.some(p=>f.path===p||(p.endsWith('/')&&f.path.startsWith(p))))) {await this.applications.discard(r.applyId);throw new Error('Protected or previously ignored paths cannot be applied automatically.');}
    await this.records.save(id,r);
   }
   // Durable receipts make a repeated Apply safe, even if the desktop closed mid-apply.
   const result=r.review.files.length ? await this.applications.restore(r.applyId,r.root,r.review.files.map(f=>f.path)) : {results:[]};
   r.results=result.results.map(f=>({...f,status:f.status==='restored'?'applied':f.status}));
   r.status=r.results.every(f=>f.status==='applied')?'applied':r.results.some(f=>f.status==='applied')?'partially_applied':'conflicts';
   await this.records.save(id,r);return {status:r.status,results:r.results};
  }finally{this.busy=false;}
 }
 async discard(id,root) {const r=await this.read(id,root);for(const child of Object.values(r.children||{}))await this.discard(child.id,r.worktree);await this.git(r.root,['worktree','remove','--force',r.worktree]);if(r.applyId)await this.applications.discard(r.applyId);await this.records.discard(id);return{discarded:true};}
}
