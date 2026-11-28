import {test} from 'node:test';
import assert from 'node:assert/strict';
import {approvedPlan, normalizeSettings, recoverRuns} from '../electron/workflow.mjs';
test('plan permission normalization and build authorization reject stale, consumed and wrong-workspace plans',()=>{
 assert.equal(normalizeSettings({workMode:'plan',write:true}).write,false);
 assert.equal(normalizeSettings({write:true}).workMode,'chat');
 const old={id:'old',root:'/work',status:'ready'}, latest={id:'new',root:'/work',status:'ready'};
 const chat={messages:[{plan:old},{plan:latest}]};
 assert.throws(()=>approvedPlan(chat,'old','/work'),/latest/);
 assert.throws(()=>approvedPlan(chat,'new','/elsewhere'),/workspace/);
 assert.equal(approvedPlan(chat,'new','/work'),latest);
 latest.status='building'; assert.throws(()=>approvedPlan(chat,'new','/work'),/already/);
});
test('restart marks incomplete runs and builds interrupted without replaying them',()=>{
 const state={conversations:[{messages:[{plan:{status:'building'}},{run:{status:'running',stages:[{status:'complete'},{status:'running'},{status:'queued'}]}}]}]};
 recoverRuns(state); const [plan,response]=state.conversations[0].messages;
 assert.equal(plan.plan.status,'interrupted'); assert.equal(response.run.status,'interrupted'); assert.ok(response.error);
 assert.deepEqual(response.run.stages.map(s=>s.status),['complete','interrupted','interrupted']);
});
