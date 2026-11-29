import {test} from 'node:test';
import assert from 'node:assert/strict';
import {orchestrate} from '../electron/orchestrator.mjs';
const specs=['a','b','c','d'].map(id=>({id,title:id,description:id,checks:[],dependsOn:id==='d'?['a','b','c']:[]}));
async function run({fail=false,cancel=false,resumeTasks}={}){
 const controller=new AbortController(),events=[],writes=[],finished=new Set(resumeTasks?.filter(t=>t.status==='done').map(t=>t.id));let active=0,peak=0;
 let release;const gate=new Promise(r=>release=r);
 let snapshot=0;
 const call=async(name,input)=>{
  if(name==='workspace_isolation'){
   if(input.action==='fork')return{id:input.taskId,path:'/task/'+input.taskId};
   return{conflicts:[],integrated:input.taskIds || []};
  }
  if(name==='workspace_review')return input.action==='start'?{snapshotId:String(++snapshot)}:{files:[]};
  if(!input.write)return{text:'Answer'};
  const id=JSON.parse(input.prompt.match(/Current task: (.*)/)[1]).id;writes.push({id,root:input.root});active++;peak=Math.max(peak,active);
  if(id!=='d'&&!resumeTasks){if(active===3)release();await gate;}
  if(id==='d')assert.deepEqual([...finished].sort(),['a','b','c']);
  if(cancel)controller.abort();active--;finished.add(id);
  return{text:'```tandem_result\n'+JSON.stringify({status:fail&&id==='a'?'failed':'done',summary:id})+'\n```'};
 };
 let error;try{await orchestrate({prompt:'build',root:'/combined',sourceRoot:'/source',messages:[],mode:'normal',plan:{text:'Plan',request:'Work',tasks:specs},isolation:{id:'build'},resumeTasks,signal:controller.signal,call,emit:e=>events.push(e)});}catch(e){error=e;}
 return{writes,events,peak,error};
}
test('three independent tasks overlap in distinct roots; dependent task waits for integration',async()=>{const h=await run();assert.equal(h.error,undefined);assert.equal(h.peak,3);assert.deepEqual(h.writes.map(w=>w.root),['/task/a','/task/b','/task/c','/task/d']);});
test('failure preserves successful running peers and never starts dependents',async()=>{const h=await run({fail:true});assert.ok(h.error);assert.equal(h.writes.length,3);for(const id of ['b','c'])assert.equal(h.events.filter(e=>e.task?.id===id).at(-1).task.status,'done');});
test('cancellation does not launch pending dependent work',async()=>{const h=await run({cancel:true});assert.match(h.error.message,/Cancelled/);assert.equal(h.writes.length,3);});

test('retry skips completed independent peers even when an earlier task failed',async()=>{
 const resumeTasks=specs.map(t=>({...t,status:['b','c'].includes(t.id)?'done':t.id==='a'?'failed':'pending',summary:'prior',tests:[],commands:[]}));
 const h=await run({resumeTasks});assert.equal(h.error,undefined);assert.deepEqual(h.writes.map(w=>w.id),['a','d']);
});

test('waiting for one task workspace does not wait for an unrelated writer',async()=>{
 const {runProcess,waitForProcesses}=await import('../mcp/core.mjs');
 const controller=new AbortController();
 const running=runProcess(process.execPath,['-e','setTimeout(()=>{},20000)'],{cwd:'/tmp',signal:controller.signal}).catch(e=>e);
 try{await waitForProcesses('/unrelated-task');}finally{controller.abort();await running;await waitForProcesses();}
});
