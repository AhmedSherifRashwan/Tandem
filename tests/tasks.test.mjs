import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parsePlan,validateTasks,checkResults,planTasks} from '../electron/tasks.mjs';
import {orchestrate} from '../electron/orchestrator.mjs';
import {recoverRuns,resumableRun} from '../electron/workflow.mjs';
const tasks=[{id:'a',title:'First task',description:'Implement a',dependsOn:[],checks:['npm test']},{id:'b',title:'Second task',description:'Implement b',dependsOn:['a'],checks:[]}];
test('plan tasks require unambiguous valid structure and ordered dependencies',()=>{
 const text='The plan.\n```tandem_tasks\n'+JSON.stringify({tasks})+'\n```';
 assert.deepEqual(parsePlan(text),{text:'The plan.',tasks});
 assert.throws(()=>parsePlan(text+'\n'+text),/Missing/);
 assert.throws(()=>validateTasks([{...tasks[0],dependsOn:['b']},tasks[1]]),/earlier/);
 assert.throws(()=>validateTasks([tasks[0],tasks[0]]),/unique/);
 assert.throws(()=>validateTasks([{...tasks[0],checks:'npm test'}]),/checks/);
 assert.equal(planTasks({text:'Older plan'}).length,1);
});
test('test results use observed exact commands, preserve failure and do not accept unrelated commands',()=>{
 assert.deepEqual(checkResults(['npm test'],[]).map(t=>t.status),['not_observed']);
 const results=checkResults(['npm test','npm run lint','npm run build'],[{command:"/bin/zsh -lc 'npm test'",status:'complete',exitCode:1,output:'failed'},{command:'npm run lint && true',status:'complete',exitCode:0},{command:'npm run build',status:'running'}]);
 assert.deepEqual(results.map(t=>t.status),['failed','not_observed','running']);
 assert.equal(checkResults(['npm test'],[{command:'npm test',exitCode:1},{command:'npm test',exitCode:0}])[0].status,'passed');
});
async function execute({exitCode=0,missing=false,abort=false,report='done',finalOnly=false,resumeTasks}={}) {
 const events=[],writes=[],controller=new AbortController();let snapshots=0;
 const args={resumeTasks,prompt:'build',messages:[],root:'/tmp',mode:'normal',web:false,write:true,plan:{version:1,text:'Approved scope',request:'Implement a and b',tasks},signal:controller.signal,emit:e=>events.push(e),call:async(name,input,_signal,onProgress)=>{
  if(name==='workspace_review') {
   if(input.action==='start')return{snapshotId:`snapshot-${++snapshots}`};
   if(input.action==='finish')return{checkpointId:input.snapshotId,files:[{path:`file-${snapshots}`,status:'modified',diff:'+change',restorable:true}]};
   return{};
  }
  if(input.write) {
   writes.push(input.prompt);
   if(!missing && !finalOnly)onProgress({liveText:'working',activities:[{id:'check',kind:'command',command:'npm test',status:'complete',exitCode,output:exitCode?'FAIL':'PASS'}]});
   if(abort)controller.abort();
   return{text:'```tandem_result\n'+JSON.stringify({status:report,summary:'Task implementation summary'})+'\n```',...(finalOnly ? {commands:[{id:'check',kind:'command',command:'npm test',status:'complete',exitCode,output:'Final evidence'}]} : {})};
  }
  return{text:'Read-only answer'};
 }};
 let error;try{await orchestrate(args);}catch(e){error=e;}
 return{events,writes,error};
}
test('tasks execute sequentially with independent diffs and observed passing checks',async()=>{
 const h=await execute();assert.equal(h.error,undefined);assert.equal(h.writes.length,2);
 const final=h.events.filter(e=>e.type==='task' && e.task.status==='done').map(e=>e.task);
 assert.deepEqual(final.map(t=>t.id),['a','b']);assert.equal(final[0].tests[0].status,'passed');
 assert.equal(final[0].review.files[0].path,'file-1');assert.equal(final[1].review.files[0].path,'file-2');
 assert.equal(final[0].review.checkpointId,undefined);assert.equal(final[0].review.files[0].restorable,false);
});
test('failed or missing test evidence stops dependent tasks instead of claiming done',async()=>{
 for(const options of [{exitCode:1},{missing:true}]){
  const h=await execute(options);assert.equal(h.writes.length,1);assert.match(h.error.message,/needs review/);
  const last=h.events.filter(e=>e.type==='task'&&e.task.id==='a').at(-1).task;
  assert.equal(last.status,'needs_review');assert.ok(last.review.files.length);
  assert.ok(!h.events.some(e=>e.type==='task'&&e.task.id==='b'&&e.task.status==='running'));
 }
});
test('blocked and cancelled tasks retain evidence and never start the next task',async()=>{
 for(const options of [{report:'blocked'},{abort:true}]){
  const h=await execute(options);assert.equal(h.writes.length,1);assert.ok(h.error);
  const last=h.events.filter(e=>e.type==='task'&&e.task.id==='a').at(-1).task;
  assert.equal(last.status,options.abort?'cancelled':'blocked');assert.ok(last.review);
 }
});
test('restart preserves completed tasks and marks only the active task interrupted',()=>{
 const state={conversations:[{messages:[{run:{status:'running',stages:[],tasks:[{status:'done'},{status:'running'},{status:'pending'}]}}]}]};
 recoverRuns(state);assert.deepEqual(state.conversations[0].messages[0].run.tasks.map(t=>t.status),['done','interrupted','pending']);
});

test('final MCP command evidence completes checks even when progress updates were unavailable',async()=>{const h=await execute({finalOnly:true});assert.equal(h.error,undefined);const tasks=h.events.filter(e=>e.type==='task'&&e.task.status==='done').map(e=>e.task);assert.equal(tasks[0].tests[0].status,'passed');});

test('resume skips completed tasks, resets failed evidence and preserves the previous attempt',async()=>{
 const saved=tasks.map((t,i)=>({...t,status:i?'failed':'done',summary:'saved',attempt:1,commands:[],tests:i?[]:[{command:'npm test',status:'passed'}],review:{files:[]}}));
 const h=await execute({resumeTasks:saved});assert.equal(h.error,undefined);assert.equal(h.writes.length,1);
 assert.match(h.writes[0],/Current task: {"id":"b"/);
 assert.deepEqual(saved.map(t=>t.status),['done','failed']);
 const last=h.events.filter(e=>e.type==='task').at(-1).task;assert.equal(last.status,'done');assert.equal(last.attempt,2);
 const complete=await execute({resumeTasks:saved.map(t=>({...t,status:'done'}))});assert.equal(complete.writes.length,0);assert.equal(complete.error,undefined);
});
test('resume authorization rejects stale attempts, wrong workspace, superseded plans and restored files',()=>{
 const plan={id:'p',root:'/work',tasks,text:'scope'},run={id:'r',planId:'p',kind:'build',isolation:{id:'isolation',status:'ready'},root:'/work',status:'interrupted',tasks:tasks.map(t=>({...t,status:'pending'}))};
 const chat={messages:[{plan},{run}]};assert.equal(resumableRun(chat,'r','/work').plan,plan);
 assert.throws(()=>resumableRun(chat,'r','/other'),/workspace/);
 run.status='complete';assert.throws(()=>resumableRun(chat,'r','/work'),/stopped/);run.status='failed';
 chat.messages.push({run:{...run,id:'r2'}});assert.throws(()=>resumableRun(chat,'r','/work'),/latest attempt/);chat.messages.pop();
 run.review={files:[{restoredAt:'today'}]};assert.throws(()=>resumableRun(chat,'r','/work'),/restored/);delete run.review;
 chat.messages.push({plan:{...plan,id:'new'}});assert.throws(()=>resumableRun(chat,'r','/work'),/latest plan/);
});
