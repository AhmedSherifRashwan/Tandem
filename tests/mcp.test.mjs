import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('real MCP stdio handshake, file lifecycle, stale-write rejection and containment', async () => {
 const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tandem-mcp-'));
 const client = new Client({name:'integration-test', version:'1.0.0'});
 try {
  await fs.writeFile(path.join(root,'hello.txt'), 'before');
  await client.connect(new StdioClientTransport({ command: process.execPath, args:[fileURLToPath(new URL('../mcp/server.mjs', import.meta.url))], stderr:'pipe' }));
  const list = await client.listTools(); assert.equal(list.tools.length,10);
  const call = (name,args) => client.callTool({name,arguments:{root,...args}});
  const read = await call('workspace_read',{file:'hello.txt'}); assert.equal(JSON.parse(read.content[0].text).text,'before');
  const save = await call('workspace_write',{file:'hello.txt',previous:'before',text:'after'}); assert.ok(!save.isError); assert.match(JSON.parse(save.content[0].text).diff,/\+after/);
  const stale = await call('workspace_write',{file:'hello.txt',previous:'before',text:'oops'}); assert.ok(stale.isError); assert.match(stale.content[0].text,/changed on disk/);
  await fs.symlink('/etc/hosts',path.join(root,'outside')); const escaped = await call('workspace_read',{file:'outside'}); assert.ok(escaped.isError); assert.match(escaped.content[0].text,/outside/);
  const command = await call('workspace_command',{command:'printf tandem-mcp-ok'}); assert.equal(JSON.parse(command.content[0].text).stdout,'tandem-mcp-ok');
 } finally { await client.close(); await fs.rm(root,{recursive:true,force:true}); }
});

test('MCP adapters invoke CLIs over stdin and parse both providers (test fixtures)', async () => {
 const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tandem-adapters-'));
 const client = new Client({name:'adapter-test', version:'1.0.0'});
 try {
  const claude = path.join(root,'claude-fixture'); const codex = path.join(root,'codex-fixture');
  const fixture = output => `#!${process.execPath}\nlet input=''; process.stdin.on('data',d=>input+=d); process.stdin.on('end',()=>console.log(JSON.stringify(${output})));\n`;
  await fs.writeFile(claude, fixture(`{type:'result',result:'Claude received: '+input}`), {mode:0o755});
  await fs.writeFile(codex, fixture(`{type:'item.completed',item:{type:'agent_message',text:'Codex received: '+input}}`), {mode:0o755});
  await client.connect(new StdioClientTransport({ command:process.execPath,args:[fileURLToPath(new URL('../mcp/server.mjs',import.meta.url))],env:{TANDEM_CLAUDE_BIN:claude,TANDEM_CODEX_BIN:codex},stderr:'pipe' }));
  const denied = await client.callTool({name:'agent_generate',arguments:{provider:'codex',root,prompt:'write',workMode:'plan',write:true}});
  assert.ok(denied.isError); assert.match(denied.content[0].text,/Plan mode cannot/);
  for(const provider of ['claude','codex']) {
   const result = await client.callTool({name:'agent_generate',arguments:{provider,root,prompt:'hello $(do not execute)',web:false,write:false}});
   assert.ok(!result.isError); assert.match(JSON.parse(result.content[0].text).text,/received: hello \$\(do not execute\)/);
  }
 } finally {await client.close(); await fs.rm(root,{recursive:true,force:true});}
});

test('concurrent MCP calls deliver real CLI progress before results and cancel without late updates', async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'tandem-stream-'));const client=new Client({name:'stream-test',version:'1'});
 try {
  const bins={};
  for(const provider of ['claude','codex']) {
   const file=path.join(root,provider);bins[`TANDEM_${provider.toUpperCase()}_BIN`]=file;
   const events=provider==='claude' ? [
    {type:'stream_event',event:{type:'message_start',message:{id:'m'}}},
    {type:'stream_event',event:{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'Claude partial'}}}
   ] : [{type:'item.updated',item:{id:'m',type:'agent_message',text:'Codex partial'}}];
   const result=provider==='claude'?{type:'result',result:'Claude final'}:{type:'item.completed',item:{id:'m',type:'agent_message',text:'Codex final'}};
   await fs.writeFile(file,`#!${process.execPath}\nprocess.stdin.resume();process.stdin.on('end',()=>{for(const e of ${JSON.stringify(events)})console.log(JSON.stringify(e));setTimeout(()=>console.log(JSON.stringify(${JSON.stringify(result)})),700);});`,{mode:0o755});
  }
  await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../mcp/server.mjs',import.meta.url))],env:bins,stderr:'pipe'}));
  const updates={claude:[],codex:[]},done={claude:false,codex:false};
  await Promise.all(['claude','codex'].map(async provider=>{
   const result=await client.callTool({name:'agent_generate',arguments:{provider,root,prompt:'hello'}},undefined,{onprogress:p=>{assert.equal(done[provider],false);updates[provider].push(JSON.parse(p.message));}});
   done[provider]=true;assert.ok(!result.isError);
  }));
  assert.match(updates.claude[0].liveText,/Claude partial/);assert.match(updates.codex[0].liveText,/Codex partial/);
  assert.ok(updates.claude.every(p=>!p.liveText.includes('Codex')));assert.ok(updates.codex.every(p=>!p.liveText.includes('Claude')));
  const controller=new AbortController();let count=0;
  await assert.rejects(client.callTool({name:'agent_generate',arguments:{provider:'codex',root,prompt:'cancel'}},undefined,{signal:controller.signal,onprogress:()=>{count++;controller.abort();}}));
  await new Promise(r=>setTimeout(r,800));assert.equal(count,1);
  await fs.writeFile(bins.TANDEM_CLAUDE_BIN,`#!${process.execPath}\nconsole.log(JSON.stringify({type:'system',secret:'PRIVATE_CANARY'}));process.exit(1);`,{mode:0o755});
  const failed=await client.callTool({name:'agent_generate',arguments:{provider:'claude',root,prompt:'fail'}});
  assert.ok(failed.isError);assert.ok(!JSON.stringify(failed).includes('PRIVATE_CANARY'));
 } finally {await client.close();await fs.rm(root,{recursive:true,force:true});}
});
