// Opt-in live provider check; consumes provider usage. Uses only an isolated read-only fixture.
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const provider=process.argv[2] || 'codex';
if(!['claude','codex'].includes(provider))throw new Error('Choose claude or codex.');
const root=await fs.mkdtemp(path.join(os.tmpdir(),'tandem-live-stream-'));
const client=new Client({name:'tandem-live-stream-check',version:'1'});
try {
 await fs.writeFile(path.join(root,'hello.txt'),'streaming-check');
 await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../mcp/server.mjs',import.meta.url))],stderr:'pipe'}));
 let updates=0, sawText=false,sawTool=false;
 const result=await client.callTool({name:'agent_generate',arguments:{provider,root,workMode:'plan',write:false,web:false,prompt:'Give a brief status update, then read hello.txt with a read-only tool and report its word. Do not modify any file. Keep your final answer to one sentence.'}},undefined,{timeout:180000,onprogress:p=>{const s=JSON.parse(p.message);updates++;sawText ||= Boolean(s.liveText);sawTool ||= Boolean(s.activities.length);}});
 if(result.isError)throw new Error(result.content.map(c=>c.text || '').join('\n'));
 assert.ok(updates>0 && sawText && sawTool,'Expected public text and tool activity through MCP before the final response.');
 assert.equal(await fs.readFile(path.join(root,'hello.txt'),'utf8'),'streaming-check');
 console.log(`${provider}: live MCP streaming passed (${updates} progress updates, public text and tool activity, unchanged workspace).`);
} finally {await client.close();await fs.rm(root,{recursive:true,force:true});}
