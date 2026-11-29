import {planTasks} from './tasks.mjs';
export function normalizeSettings(settings = {}) {
 const workMode = settings.workMode === 'plan' ? 'plan' : 'chat';
 return { web: settings.web === true, mode: settings.mode === 'deep' ? 'deep' : 'normal', workMode, write: workMode === 'chat' && settings.write === true };
}
export function approvedPlan(chat, planId, root) {
 const plans = chat.messages.filter(m => m.plan).map(m => m.plan);
 const plan = plans.find(p => p.id === planId);
 if (!plan || plan !== plans.at(-1)) throw new Error('Choose the latest plan version before building.');
 if (plan.root !== root) throw new Error('Open the workspace this plan was created for before building.');
 if (plan.status !== 'ready') throw new Error('This plan has already been started. Revise it before another build.');
 return plan;
}
export function recoverRuns(state) {
 for (const chat of state.conversations) for (const message of chat.messages) {
  if (message.run) message.stages = message.run.stages;
  if (message.run?.status === 'running') {
   for(const task of message.run.tasks || []) if(task.status==='running') task.status='interrupted';
   message.run.status = 'interrupted'; message.run.finishedAt = new Date().toISOString();
   message.run.stages.forEach(s => { if (['running','queued'].includes(s.status)) s.status = 'interrupted'; });
   message.text = 'The app closed before this run finished. Work may remain on disk. Inspect Changes, then resume the unfinished tasks or revise the plan.';
   message.error = true;
  }
  if (message.plan?.status === 'building') message.plan.status = 'interrupted';
 }
 return state;
}

export function resumableRun(chat, runId, root) {
 const builds=chat.messages.filter(m=>m.run?.kind==='build').map(m=>m.run);
 const run=builds.find(r=>r.id===runId);
 const plan=chat.messages.filter(m=>m.plan).at(-1)?.plan;
 if (!run || !plan || run.planId!==plan.id) throw new Error('Resume requires the latest plan.');
 if (builds.filter(r=>r.planId===plan.id).at(-1)!==run) throw new Error('Resume the latest attempt, not an older run.');
 if (!['failed','cancelled','interrupted'].includes(run.status)) throw new Error('Only a stopped or failed build can resume.');
 if (run.root!==root || plan.root!==root) throw new Error('Open the original workspace before resuming.');
 if (builds.filter(r=>r.planId===plan.id).some(r=>r.review?.files?.some(f=>f.restoredAt) || r.tasks?.some(t=>t.review?.files?.some(f=>f.restoredAt)))) throw new Error('Files from this build were restored. Revise the plan before building again.');
 if(!run.isolation)throw new Error('This older build ran in the original workspace. Revise the plan to start an isolated build.');
 if(run.isolation.status!=='ready')throw new Error('This build has entered Apply. Revise the plan before building again.');
 const specs=planTasks(plan);
 if (!Array.isArray(run.tasks) || run.tasks.length!==specs.length || specs.some((t,i)=>t.id!==run.tasks[i].id)) throw new Error('Saved tasks are unavailable. Revise the plan.');

 const tasks=specs.map((spec,i)=>{
  const task=run.tasks[i];
  if(task.status==='done' && spec.dependsOn.some(id=>run.tasks.find(t=>t.id===id)?.status!=='done'))throw new Error('Saved task dependencies are inconsistent. Revise the plan.');
  return {...structuredClone(task),...spec,attempt:task.attempt ?? (task.status==='pending' ? 0 : 1),carriedForward:task.status==='done'};
 });
 return {plan,run,tasks};
}
