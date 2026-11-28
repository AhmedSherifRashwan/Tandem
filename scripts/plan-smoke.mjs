import { _electron as electron, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runProcess } from '../mcp/core.mjs';
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'tandem-plan-test-'));
const workspace = path.join(temp,'workspace'); await fs.mkdir(workspace);
await runProcess('git',['init'],{cwd:workspace});
await fs.writeFile(path.join(workspace,'hello.txt'),'user work\n');
await runProcess('git',['add','hello.txt'],{cwd:workspace});
await fs.writeFile(path.join(workspace,'hello.txt'),'user work before run\n');
const log = path.join(temp,'calls.jsonl');
const live = process.argv.includes('--live');
const fixture = provider => `#!${process.execPath}
const fs=require('node:fs');
if(process.argv.includes('--version')) {console.log('fixture 1.0');process.exit(0);}
let input='';process.stdin.on('data',d=>input+=d);process.stdin.on('end',()=>{
 const write=process.argv.includes('workspace-write');
 fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({provider:${JSON.stringify(provider)},write,args:process.argv})+'\\n');
 if(write) fs.appendFileSync('hello.txt','agent addition\\n');
 const text=write?'Updated hello.txt; fixture validation passed.':'## Goal and scope\\nAppend one greeting to hello.txt.\\n## Affected files\\nhello.txt\\n## Ordered tasks\\n1. Preserve existing text.\\n2. Append a greeting.\\n## Acceptance checks\\nCheck the existing text remains and the greeting appears once.\\n## Risks\\nAvoid duplicate greetings.';
 const suffix=write?{status:'done',summary:'Updated hello.txt'}:{tasks:[{id:'task-1',title:'Append greeting',description:'Preserve existing text and append one greeting.',dependsOn:[],checks:[]}]};
 const answer=text+'\\n\\n'+String.fromCharCode(96).repeat(3)+(write?'tandem_result':'tandem_tasks')+'\\n'+JSON.stringify(suffix)+'\\n'+String.fromCharCode(96).repeat(3);
 const output=${provider === 'claude' ? "{type:'result',result:answer}" : "{type:'item.completed',item:{type:'agent_message',text:answer}}"};
 setTimeout(()=>{ if(write && input.includes('FAIL_BUILD')) process.exit(1); console.log(JSON.stringify(output)); },write && input.includes('SLOW_BUILD')?15000:250);
});`;
const env={...process.env};
if(!live) for(const provider of ['claude','codex']) {const file=path.join(temp,provider);await fs.writeFile(file,fixture(provider),{mode:0o755});env[`TANDEM_${provider.toUpperCase()}_BIN`]=file;}
const launch=()=>electron.launch({...process.env.TANDEM_PACKAGED_APP ? {executablePath:process.env.TANDEM_PACKAGED_APP,args:[`--user-data-dir=${temp}`]} : {args:['.',`--user-data-dir=${temp}`]}, env});
let desktop;
try {
 desktop=await launch(); let page=await desktop.firstWindow(); await page.waitForSelector('.welcome');
 await desktop.evaluate(({dialog},workspace)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[workspace]});},workspace);
 await page.getByRole('button',{name:'Open a workspace'}).click();
 await page.getByRole('button',{name:'Plan',exact:true}).click();
 await expect(page.getByRole('checkbox',{name:'Allow workspace changes'})).toBeDisabled();
 const denied=await page.evaluate(async()=>{try{await window.tandem.workspace('workspace_command',{command:'touch forbidden'});return '';}catch(e){return String(e);}});
 assert.match(denied,/Plan mode is read-only/);
 const send=async(text)=>{await page.getByRole('textbox',{name:'Message Claude and Codex'}).fill(text);await page.getByRole('button',{name:'Send message'}).click();await page.waitForSelector('.working',{timeout:10000});await page.waitForSelector('.working',{state:'detached',timeout:240000});};
 await send('Plan a small change to hello.txt: preserve all existing text and append one greeting. Inspect the file. Do not implement anything. Keep the plan concise.');
 await expect(page.getByRole('button',{name:'Build this plan',exact:true})).toBeEnabled();
 assert.equal(await fs.readFile(path.join(workspace,'hello.txt'),'utf8'),'user work before run\n');
 let state=await page.evaluate(()=>window.tandem.state());
 assert.equal(state.conversations[0].messages.at(-1).run.status,'complete');
 assert.equal(state.conversations[0].messages.at(-1).plan.version,1);
 const inspections=state.conversations[0].messages.at(-1).run.stages.filter(s=>s.stage==='Inspect & propose');
 assert.equal(inspections.length,2); assert.ok(inspections.every(s=>s.status==='complete'), inspections.filter(s=>s.status!=='complete').map(s=>`${s.provider}: ${s.text}`).join('\n'));
 await fs.mkdir('test-results',{recursive:true});
 await page.screenshot({path:'test-results/tandem-plan.png'});
 if(!live) {
  assert.ok((await fs.readFile(log,'utf8')).trim().split('\n').map(JSON.parse).every(c=>!c.write));
  await page.getByRole('button',{name:'Revise plan',exact:true}).click();
  await send('Revise the plan to keep the existing text and verify the greeting appears once.');
  await expect(page.getByRole('button',{name:'Build this plan',exact:true}).first()).toBeDisabled();
  await page.getByRole('button',{name:'Build this plan',exact:true}).last().click();
  await expect(page.getByRole('progressbar',{name:'Run progress'})).toBeVisible();
  await page.waitForSelector('.working',{state:'detached',timeout:30000});
  await expect(page.getByText('Changes from this run',{exact:true})).toBeVisible();
  await expect(page.locator('.run-review summary')).toContainText('hello.txt');
  await page.locator('.run-review summary').click();
  await expect(page.locator('.run-review .diff')).toContainText('+agent addition');
  await expect(page.locator('.run-review .diff')).not.toContainText('-user work\n');
  state=await page.evaluate(()=>window.tandem.state());
  assert.equal(state.conversations[0].messages.at(-1).run.status,'complete');
  const built=state.conversations[0].messages.filter(m=>m.plan).at(-1).plan;
  assert.equal(built.status,'built');
  const replay=await page.evaluate(async({id,planId})=>{try{await window.tandem.send({id,planId,prompt:'again'});return '';}catch(e){return String(e);}},{id:state.conversations[0].id,planId:built.id});
  assert.match(replay,/already been started/);
  await fs.mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/tandem-plan-build.png'});
  // Restore through the UI after a full app/MCP restart.
  await desktop.close(); desktop=null; desktop=await launch(); page=await desktop.firstWindow();
  await page.waitForSelector('.message > .review-button'); await page.locator('.message > .review-button').last().click();
  await page.getByRole('checkbox',{name:'Select hello.txt for restore'}).check();
  await desktop.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:0});});
  await page.getByRole('button',{name:'Restore selected files',exact:false}).click();
  await expect(page.getByRole('button',{name:'Restore selected files',exact:false})).toBeEnabled();
  assert.match(await fs.readFile(path.join(workspace,'hello.txt'),'utf8'),/agent addition/);
  await desktop.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1});});
  await page.getByRole('button',{name:'Restore selected files',exact:false}).click();
  await expect(page.locator('.restore-results')).toContainText('Restored to pre-run state');
  assert.equal(await fs.readFile(path.join(workspace,'hello.txt'),'utf8'),'user work before run\n');
  await expect(page.getByRole('checkbox',{name:'Select hello.txt for restore'})).toBeDisabled();
  await page.screenshot({path:'test-results/tandem-restore.png'});
  await send('FAIL_BUILD: create a new plan version.');
  await page.getByRole('button',{name:'Build this plan',exact:true}).last().click();
  await page.waitForSelector('.working',{state:'detached',timeout:30000});
  state=await page.evaluate(()=>window.tandem.state());
  assert.equal(state.conversations[0].messages.at(-1).run.status,'failed');
  assert.ok(state.conversations[0].messages.at(-1).run.review.files.length);
  await fs.appendFile(path.join(workspace,'hello.txt'),'later user work\n');
  await page.getByRole('checkbox',{name:'Select hello.txt for restore'}).check();
  await page.getByRole('button',{name:'Restore selected files',exact:false}).click();
  await expect(page.locator('.restore-results')).toContainText('Later edits were left untouched');
  assert.match(await fs.readFile(path.join(workspace,'hello.txt'),'utf8'),/later user work/);
  await send('SLOW_BUILD: create a new plan version.');
  await page.getByRole('button',{name:'Build this plan',exact:true}).last().click();
  await expect(page.locator('.working')).toContainText('Task task-1: Append greeting');
  // Wait for the actual writer, not merely its queued stage.
  await page.waitForFunction(()=>[...document.querySelectorAll('.working details')].some(d=>d.textContent.includes('Task task-1: Append greeting') && d.querySelector('.stage-icon.running')));
  await new Promise(resolve=>setTimeout(resolve,400));
  await page.getByRole('button',{name:'Stop response'}).click();
  await page.waitForSelector('.working',{state:'detached',timeout:15000});
  state=await page.evaluate(()=>window.tandem.state());
  assert.equal(state.conversations[0].messages.at(-1).run.status,'cancelled');
  assert.ok(state.conversations[0].messages.at(-1).run.review.files.length);
 }
 await desktop.close(); desktop=null;
 desktop=await launch();page=await desktop.firstWindow();await page.waitForSelector('.plan-card');
 const restored=await page.evaluate(()=>window.tandem.state());
 assert.equal(restored.conversations[0].messages.length,state.conversations[0].messages.length);
 assert.equal(restored.conversations[0].messages.at(-1).run.status,state.conversations[0].messages.at(-1).run.status);
 if(!live) {await page.evaluate(id=>window.tandem.deleteChat(id),restored.conversations[0].id); assert.equal((await fs.readdir(path.join(temp,'checkpoints'))).length,0);}
 console.log(live?'Live read-only Plan passed: both providers, saved plan, unchanged workspace, restart.':'Plan/build desktop workflow passed: MCP permission denial, versions, progress, actual file diff, replay rejection, failure/cancellation reviews, restart, confirmed selected restore, later-edit conflicts, checkpoint cleanup.');
} finally {if(desktop)await desktop.close();await fs.rm(temp,{recursive:true,force:true});}
