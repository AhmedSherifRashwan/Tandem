import {_electron as electron,expect} from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'tandem-stream-ui-'));const workspace=path.join(temp,'workspace');await fs.mkdir(workspace);
const env={...process.env};
for(const provider of ['claude','codex']) {
 const file=path.join(temp,provider);env[`TANDEM_${provider.toUpperCase()}_BIN`]=file;
 const partial=provider==='claude' ? [
  {type:'stream_event',event:{type:'message_start',message:{id:'m'}}},
  {type:'stream_event',event:{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'Claude is inspecting the request.'}}},
  {type:'stream_event',event:{type:'content_block_delta',index:1,delta:{type:'thinking_delta',thinking:'PRIVATE_CANARY'}}},
  {type:'assistant',message:{id:'tools',content:[{type:'tool_use',id:'r',name:'Read',input:{file_path:'hello.txt'}}]}}
 ] : [
  {type:'item.updated',item:{id:'m',type:'agent_message',text:'Codex is checking the workspace.'}},
  {type:'item.started',item:{id:'c',type:'command_execution',command:'cat hello.txt',aggregated_output:'First output line'+ '\nMore command output'.repeat(80),status:'in_progress'}},
  {type:'item.completed',item:{id:'r',type:'reasoning',text:'PRIVATE_CANARY'}}
 ];
 const result=provider==='claude'?{type:'result',result:'Finished response from Claude.'}:{type:'item.completed',item:{id:'m',type:'agent_message',text:'Finished response from Codex.'}};
 await fs.writeFile(file,`#!${process.execPath}
 if(process.argv.includes('--version')){console.log('fixture 1');process.exit(0);}
 let prompt='';process.stdin.on('data',d=>prompt+=d);process.stdin.on('end',()=>{
 for(const event of ${JSON.stringify(partial)})console.log(JSON.stringify(event));
 setTimeout(()=>{if(prompt.includes('FAIL_STREAM')){console.log(JSON.stringify(${JSON.stringify(provider==='claude'?{type:'result',is_error:true,result:'Fixture failure'}:{type:'turn.failed',error:{message:'Fixture failure'}})}));process.exit(1);}console.log(JSON.stringify(${JSON.stringify(result)}));},prompt.includes('STOP_STREAM')?15000:4000);
 });`,{mode:0o755});
}
const launch=()=>electron.launch({...process.env.TANDEM_PACKAGED_APP?{executablePath:process.env.TANDEM_PACKAGED_APP,args:[`--user-data-dir=${temp}`]}:{args:['.',`--user-data-dir=${temp}`]},env});
let desktop;
try {
 desktop=await launch();let page=await desktop.firstWindow();await page.waitForSelector('.welcome');
 await desktop.evaluate(({dialog},workspace)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[workspace]});},workspace);
 await page.getByRole('button',{name:'Open a workspace'}).click();
 const start=async text=>{await page.getByRole('textbox',{name:'Message Claude and Codex'}).fill(text);await page.getByRole('button',{name:'Send message'}).click();};
 await start('Explain the workspace.');
 const claude=page.getByLabel('Claude Independent answer output'),codex=page.getByLabel('Codex Independent answer output');
 await expect(claude).toContainText('Claude is inspecting');await expect(codex).toContainText('Codex is checking');
 await expect(codex).toContainText('First output line');await expect(claude).toContainText('Read · hello.txt');
 await expect(page.getByRole('button',{name:'Stop response'})).toBeVisible();
 assert.ok(!(await page.locator('body').innerText()).includes('PRIVATE_CANARY'));
 const output=codex.locator('.tool-output');
 await output.evaluate(el=>{el.scrollTop=0;el.dispatchEvent(new Event('scroll',{bubbles:true}));});
 await expect(codex.getByRole('button',{name:'Follow latest output'})).toBeVisible();
 await codex.getByRole('button',{name:'Follow latest output'}).click();
 await expect.poll(()=>output.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(32);
 await fs.mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/tandem-live-stream.png'});
 await page.waitForSelector('.working',{state:'detached',timeout:30000});
 let state=await page.evaluate(()=>window.tandem.state());
 assert.equal(state.conversations[0].messages.at(-1).run.status,'complete');
 assert.ok(state.conversations[0].messages.at(-1).stages.every(s=>s.liveText));
 await page.getByRole('button',{name:'New conversation'}).click();await start('STOP_STREAM');
 await expect(page.getByLabel('Codex Independent answer output')).toContainText('Codex is checking');
 await page.getByRole('button',{name:'Stop response'}).click();await page.waitForSelector('.working',{state:'detached',timeout:15000});
 state=await page.evaluate(()=>window.tandem.state());let message=state.conversations[0].messages.at(-1);
 assert.equal(message.run.status,'cancelled');assert.ok(message.stages.some(s=>s.liveText?.includes('checking')));
 await page.getByRole('button',{name:'New conversation'}).click();await start('FAIL_STREAM');
 await page.waitForSelector('.working',{state:'detached',timeout:30000});
 state=await page.evaluate(()=>window.tandem.state());message=state.conversations[0].messages.at(-1);
 assert.equal(message.run.status,'failed');assert.ok(message.stages.some(s=>s.liveText));assert.ok(!JSON.stringify(state).includes('PRIVATE_CANARY'));
 await desktop.close();desktop=null;desktop=await launch();page=await desktop.firstWindow();await page.waitForSelector('.message.assistant');
 const restored=await page.evaluate(()=>window.tandem.state());assert.deepEqual(restored.conversations[0].messages.at(-1).stages,message.stages);
 console.log('Streaming desktop passed: simultaneous per-agent text/tool output before completion, hidden-reasoning filtering, cancellation, failure, and persisted partial output after restart.');
} finally {if(desktop)await desktop.close();await fs.rm(temp,{recursive:true,force:true});}
