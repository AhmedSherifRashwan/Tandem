import {_electron as electron,expect} from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {runProcess} from '../mcp/core.mjs';
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'tandem-tasks-')),root=path.join(temp,'workspace');await fs.mkdir(root);await runProcess('git',['init'],{cwd:root});
await fs.writeFile(path.join(root,'a.txt'),'earlier user edit\n');
await fs.writeFile(path.join(root,'check-a.cjs'),"const fs=require('node:fs');require('node:assert/strict').ok(fs.readFileSync('a.txt','utf8').endsWith('agent-a\\n'));console.log('a check passed');");
await fs.writeFile(path.join(root,'check-b.cjs'),"require('node:assert/strict').equal(require('node:fs').readFileSync('b.txt','utf8'),'agent-b\\n');console.log('b check passed');");
await runProcess('git',['-c','user.name=Fixture','-c','user.email=fixture@example.com','commit','--allow-empty','-m','Initial'],{cwd:root});
const tasks=[{id:'a',title:'Update A',description:'Preserve earlier text and append agent-a.',dependsOn:[],checks:['node check-a.cjs']},{id:'b',title:'Create B',description:'Create b.txt with agent-b.',dependsOn:['a'],checks:['node check-b.cjs']}];
const planText='## Scope\nUpdate a.txt and create b.txt.\n```tandem_tasks\n'+JSON.stringify({tasks})+'\n```';
const env={...process.env};
for(const provider of ['claude','codex']){
 const file=path.join(temp,provider);env[`TANDEM_${provider.toUpperCase()}_BIN`]=file;
 await fs.writeFile(file,`#!${process.execPath}
 const fs=require('node:fs'),{spawnSync}=require('node:child_process');
 if(process.argv.includes('--version')){console.log('fixture 1');process.exit(0);}
 let input='';process.stdin.on('data',d=>input+=d);process.stdin.on('end',()=>{
 const emit=e=>console.log(JSON.stringify(e));
 const finish=text=>emit(${provider==='claude'?"{type:'result',result:text}":"{type:'item.completed',item:{id:'answer',type:'agent_message',text}}"});
 if(!process.argv.includes('workspace-write')){setTimeout(()=>finish(${JSON.stringify(planText)}),100);return;}
 const match=input.match(/Current task: (.*)/);const task=JSON.parse(match[1]);
 if(task.id==='a')fs.appendFileSync('a.txt',input.includes('TASK_FAIL')?'bad-a\\n':'agent-a\\n');else fs.writeFileSync('b.txt','agent-b\\n');
 emit({type:'item.started',item:{id:'test',type:'command_execution',command:task.checks[0],status:'in_progress',aggregated_output:''}});
 setTimeout(()=>{
 const failOnce=task.id==='b' && input.includes('RETRY_B') && !fs.existsSync('.b-attempted');if(failOnce){fs.writeFileSync('.b-attempted','yes');fs.writeFileSync('b.txt','partial');}
 const r=spawnSync(process.execPath,['check-'+task.id+'.cjs'],{encoding:'utf8'});
 emit({type:'item.completed',item:{id:'test',type:'command_execution',command:task.checks[0],status:'completed',exit_code:r.status,aggregated_output:r.stdout+r.stderr}});
 finish(String.fromCharCode(96).repeat(3)+'tandem_result\\n'+JSON.stringify({status:'done',summary:'Implemented '+task.id})+'\\n'+String.fromCharCode(96).repeat(3));
 },input.includes('TASK_STOP')?15000:1300);
 });`,{mode:0o755});
}
const launch=()=>electron.launch({...process.env.TANDEM_PACKAGED_APP?{executablePath:process.env.TANDEM_PACKAGED_APP,args:[`--user-data-dir=${temp}`]}:{args:['.',`--user-data-dir=${temp}`]},env});
let desktop;
try{
 desktop=await launch();let page=await desktop.firstWindow();await page.waitForSelector('.welcome');
 await desktop.evaluate(({dialog},root)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root]});},root);
 await page.getByRole('button',{name:'Open a workspace'}).click();await page.getByRole('button',{name:'Plan',exact:true}).click();
 const plan=async request=>{await page.getByRole('textbox',{name:'Message Claude and Codex'}).fill(request);await page.getByRole('button',{name:'Send message'}).click();await page.waitForSelector('.working',{state:'visible'});await page.waitForSelector('.working',{state:'detached',timeout:30000});};
 await plan('Update A and create B, with checks.');
 await expect(page.getByLabel('Planned tasks').locator('.plan-task')).toHaveCount(2);
 await page.getByRole('button',{name:'Build this plan',exact:true}).click();
 await expect(page.locator('.working .plan-task.running')).toContainText('Update A');
 await expect(page.locator('.working .plan-task.pending')).toContainText('Create B');
 await expect(page.locator('.working .plan-task.done')).toContainText('Update A');
 await fs.mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/tandem-tasks.png'});
 await page.waitForSelector('.working',{state:'detached',timeout:30000});
 let state=await page.evaluate(()=>window.tandem.state());let run=state.conversations[0].messages.at(-1).run;
 assert.deepEqual(run.tasks.map(t=>t.status),['done','done'],JSON.stringify(run.tasks.map(t=>({id:t.id,tests:t.tests,commands:t.commands}))));assert.ok(run.tasks.every(t=>t.tests[0].status==='passed'));
 assert.equal(run.tasks[0].review.files[0].path,'a.txt');assert.equal(run.tasks[1].review.files[0].path,'b.txt');
 assert.match(await fs.readFile(path.join(root,'a.txt'),'utf8'),/^earlier user edit/);
 assert.equal(await fs.readFile(path.join(root,'a.txt'),'utf8'),'earlier user edit\n');await assert.rejects(fs.stat(path.join(root,'b.txt')),/ENOENT/);
 const firstIsolation=run.isolation.id;
 await page.getByRole('button',{name:'Review isolated changes',exact:true}).click();
 await expect(page.getByText('Isolated changes to apply',{exact:true})).toBeVisible();
 await page.screenshot({path:'test-results/tandem-worktree.png'});
 await desktop.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:0});});
 await page.getByRole('button',{name:'Apply reviewed changes',exact:true}).click();
 assert.equal(await fs.readFile(path.join(root,'a.txt'),'utf8'),'earlier user edit\n');
 await desktop.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1});});
 await fs.writeFile(path.join(run.executionRoot,'review-refresh.txt'),'added after review');
 await page.getByRole('button',{name:'Apply reviewed changes',exact:true}).click();
 await expect(page.getByText(/isolated files changed after review/)).toBeVisible();
 assert.equal(await fs.readFile(path.join(root,'a.txt'),'utf8'),'earlier user edit\n');
 await page.getByRole('button',{name:'Review isolated changes',exact:true}).click();
 await page.getByRole('button',{name:'Apply reviewed changes',exact:true}).click();
 await expect(page.getByRole('button',{name:'Changes applied',exact:true})).toBeVisible();
 assert.equal(await fs.readFile(path.join(root,'a.txt'),'utf8'),'earlier user edit\nagent-a\n');assert.equal(await fs.readFile(path.join(root,'b.txt'),'utf8'),'agent-b\n');assert.equal(await fs.readFile(path.join(root,'review-refresh.txt'),'utf8'),'added after review');

 const finished=page.getByLabel('Task progress');await finished.locator('.plan-task').first().locator(':scope > summary').click();
 await finished.getByRole('button',{name:'Review task changes',exact:false}).first().click();await expect(page.getByText('Changes from this task',{exact:true})).toBeVisible();
 await expect(page.locator('.run-review')).toContainText('a.txt');
 await desktop.close();desktop=null;desktop=await launch();page=await desktop.firstWindow();await page.waitForSelector('.plan-card');
 state=await page.evaluate(()=>window.tandem.state());assert.deepEqual(state.conversations[0].messages.at(-1).run.tasks.map(t=>t.status),['done','done']);
 await page.getByRole('button',{name:'New conversation'}).click();await plan('TASK_FAIL: Update A and B.');await page.getByRole('button',{name:'Build this plan',exact:true}).click();
 await page.waitForSelector('.working',{state:'visible'});await page.waitForSelector('.working',{state:'detached',timeout:30000});
 state=await page.evaluate(()=>window.tandem.state());run=state.conversations[0].messages.at(-1).run;
 assert.deepEqual(run.tasks.map(t=>t.status),['needs_review','pending']);assert.equal(run.tasks[0].tests[0].status,'failed');assert.equal(run.tasks[0].tests[0].exitCode,1);assert.ok(run.tasks[0].review.files.length);
 await page.getByRole('button',{name:'New conversation'}).click();await plan('RETRY_B: Update A and B.');await page.getByRole('button',{name:'Build this plan',exact:true}).click();
 await page.waitForSelector('.working',{state:'visible'});await page.waitForSelector('.working',{state:'detached',timeout:30000});
 state=await page.evaluate(()=>window.tandem.state());run=state.conversations[0].messages.at(-1).run;
 assert.deepEqual(run.tasks.map(t=>t.status),['done','needs_review']);
 const retryRoot=run.executionRoot, retryIsolation=run.isolation.id;const aBefore=await fs.readFile(path.join(retryRoot,'a.txt'),'utf8');const mainBefore=await fs.readFile(path.join(root,'a.txt'),'utf8');const priorId=run.id;
 await desktop.close();desktop=null;desktop=await launch();page=await desktop.firstWindow();
 await page.getByRole('button',{name:'Retry unfinished tasks',exact:true}).click();
 await page.waitForSelector('.working',{state:'visible'});await page.waitForSelector('.working',{state:'detached',timeout:30000});
 state=await page.evaluate(()=>window.tandem.state());run=state.conversations[0].messages.at(-1).run;
 assert.equal(run.resumedFrom,priorId);assert.deepEqual(run.tasks.map(t=>t.status),['done','done']);assert.equal(run.tasks[1].attempt,2);
 assert.equal(run.isolation.id,retryIsolation);assert.notEqual(retryIsolation,firstIsolation);assert.equal(await fs.readFile(path.join(root,'a.txt'),'utf8'),mainBefore);assert.equal(await fs.readFile(path.join(retryRoot,'a.txt'),'utf8'),aBefore);assert.equal(run.tasks[1].tests[0].status,'passed');
 assert.equal(state.conversations[0].messages.find(m=>m.run?.id===priorId).run.tasks[1].status,'needs_review');
 const rejected=await page.evaluate(async id=>{try{await window.tandem.send({id:(await window.tandem.state()).conversations[0].id,prompt:'',resumeRunId:id});return false;}catch{return true;}},priorId);assert.ok(rejected);
 await page.getByRole('button',{name:'New conversation'}).click();await plan('TASK_STOP: Update A and B.');await page.getByRole('button',{name:'Build this plan',exact:true}).click();
 await expect(page.locator('.working .plan-task.running')).toContainText('Update A');
 await page.waitForFunction(()=>[...document.querySelectorAll('.working .tool-activity')].some(e=>e.textContent.includes('node check-a.cjs')));
 await page.getByRole('button',{name:'Stop response'}).click();await page.waitForSelector('.working',{state:'detached',timeout:15000});
 state=await page.evaluate(()=>window.tandem.state());run=state.conversations[0].messages.at(-1).run;
 assert.deepEqual(run.tasks.map(t=>t.status),['cancelled','pending']);assert.ok(run.tasks[0].review.files.length);
 // Recreate the durable state left by an abrupt exit during the active task.
 await desktop.close();desktop=null;
 const historyPath=path.join(temp,'history.json');const interrupted=JSON.parse(await fs.readFile(historyPath,'utf8'));
 const interruptedRun=interrupted.conversations[0].messages.at(-1).run;interruptedRun.status='running';interruptedRun.tasks[0].status='running';
 await fs.writeFile(historyPath,JSON.stringify(interrupted));
 desktop=await launch();page=await desktop.firstWindow();await page.getByRole('button',{name:'Resume unfinished tasks',exact:true}).click();
 await page.waitForSelector('.working',{state:'visible'});await page.waitForSelector('.working',{state:'detached',timeout:45000});
 state=await page.evaluate(()=>window.tandem.state());run=state.conversations[0].messages.at(-1).run;
 assert.deepEqual(run.tasks.map(t=>t.status),['done','done']);assert.equal(run.tasks[0].attempt,2);
 assert.equal(state.conversations[0].messages.find(m=>m.run?.id===interruptedRun.id).run.status,'interrupted');
 console.log('Task desktop passed: plan task list, sequential pending/running/done transitions, real test exits, per-task diffs, failed-check stop, cancellation, restart persistence, failed-task retry and interrupted-task resume without replaying completed work.');
}finally{if(desktop)await desktop.close();await fs.rm(temp,{recursive:true,force:true});}
