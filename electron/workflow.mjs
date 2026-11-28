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
   message.text = 'The app closed before this run finished. Work may remain on disk. Inspect Changes before revising the plan or trying again.';
   message.error = true;
  }
  if (message.plan?.status === 'building') message.plan.status = 'interrupted';
 }
 return state;
}
