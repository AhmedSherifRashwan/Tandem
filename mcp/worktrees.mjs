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
 async read(id,root) {const r=await this.records.read(id);if(r.root!==await fs.realpath(root))throw new Error('Worktree belongs to another workspace.');if((await fs.lstat(r.worktree)).isSymbolicLink() || await fs.realpath(r.worktree)===r.root)throw new Error('The isolated worktree was replaced. Refusing to use it.');for(const snapshot of [r.baseline,r.initial,r.after])if(snapshot)snapshot.entries=Object.assign(Object.create(null),snapshot.entries);return r;}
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
 async review(id,root) {
  const r=await this.read(id,root);if(r.status!=='ready'||r.applyId)throw new Error('This attempt has already been applied.');
  const after=await capture(r.worktree),review=compare(r.initial,after);
  const reviewId=randomUUID();
  r.reviewId=reviewId;r.after=after;r.review=review;await this.records.save(id,r);
  return {...review,root:r.worktree,worktreeId:id,reviewId,note:'All isolated changes since this build began, including earlier retry attempts. Applying copies reviewed text changes into the original workspace only when its files still match the starting state. Git staging is unchanged. Ignored files are excluded.'};
 }
 async apply(id,root,reviewId) {
  if(this.busy)throw new Error('Another worktree operation is running.');this.busy=true;
  try {
   const r=await this.read(id,root);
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
 async discard(id,root) {const r=await this.read(id,root);await this.git(r.root,['worktree','remove','--force',r.worktree]);if(r.applyId)await this.applications.discard(r.applyId);await this.records.discard(id);return{discarded:true};}
}
