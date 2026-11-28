import { test } from 'node:test';
import assert from 'node:assert/strict';
import {createStream,progressStream} from '../mcp/stream.mjs';
import {runProcess,agentArgs} from '../mcp/core.mjs';
import {orchestrate} from '../electron/orchestrator.mjs';

test('Claude text deltas reconcile with complete messages and exclude thinking and raw metadata',()=>{
 const updates=[];const read=createStream('claude',s=>updates.push(s));const event=e=>read(JSON.stringify(e));
 event({type:'system',api_key:'PRIVATE'});
 event({type:'stream_event',event:{type:'message_start',message:{id:'m'}}});
 event({type:'stream_event',event:{type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:'PRIVATE'}}});
 event({type:'stream_event',event:{type:'content_block_delta',index:1,delta:{type:'text_delta',text:'Hello '}}});
 event({type:'stream_event',event:{type:'content_block_delta',index:1,delta:{type:'text_delta',text:'world'}}});
 assert.equal(updates.at(-1).liveText,'Hello world');
 event({type:'assistant',message:{id:'m',content:[{type:'thinking',thinking:'PRIVATE'},{type:'text',text:'Hello world'},{type:'tool_use',id:'t',name:'Read',input:{file_path:'hello.txt',secret:'PRIVATE'}}]}});
 assert.equal(updates.at(-1).liveText,'Hello world');
 event({type:'user',message:{content:[{type:'tool_result',tool_use_id:'t',content:'PRIVATE'}]}});
 assert.equal(updates.at(-1).activities[0].status,'complete');
 assert.match(updates.at(-1).activities[0].title,/hello.txt/);
 assert.ok(!JSON.stringify(updates).includes('PRIVATE'));
 event({type:'result',result:'Final answer'});assert.equal(updates.at(-1).liveText,'Final answer');
 assert.ok(agentArgs('claude').includes('--include-partial-messages'));
});
test('Codex item updates replace cumulative text/output, stay bounded, and ignore reasoning',()=>{
 const updates=[];const read=createStream('codex',s=>updates.push(s));const item=(type,value)=>read(JSON.stringify({type,item:value}));
 item('item.completed',{id:'r',type:'reasoning',text:'PRIVATE'});
 item('item.updated',{id:'m',type:'agent_message',text:'Hello'});
 item('item.completed',{id:'m',type:'agent_message',text:'Hello world'});
 item('item.started',{id:'c',type:'command_execution',command:'npm test',aggregated_output:'test 1',status:'in_progress'});
 item('item.completed',{id:'c',type:'command_execution',command:'npm test',aggregated_output:'test 1\ntest 2',status:'completed',exit_code:0});
 assert.equal(updates.at(-1).liveText,'Hello world');assert.equal(updates.at(-1).activities.length,1);assert.equal(updates.at(-1).activities[0].output,'test 1\ntest 2');
 item('item.started',{id:'tool',type:'mcp_tool_call',server:'server',tool:'read',arguments:{secret:'PRIVATE'}});
 assert.ok(!JSON.stringify(updates).includes('PRIVATE'));
 item('item.updated',{id:'m',type:'agent_message',text:'x'.repeat(200000)});
 assert.equal(updates.at(-1).liveText.length,120000);assert.ok(updates.at(-1).streamTruncated);
 read('not json');read('{"type":"unknown"}');
});
test('process framing preserves split UTF-8 and flushes the final unterminated line',async()=>{
 const lines=[];
 const script="const b=Buffer.from('héllo\\nlast');process.stdout.write(b.subarray(0,2));setTimeout(()=>process.stdout.write(b.subarray(2)),30)";
 await runProcess(process.execPath,['-e',script],{onLine:line=>lines.push(line)});
 assert.deepEqual(lines,['héllo','last']);
});
test('MCP progress flushes its final batch, isolates tokens and stops after close or cancellation',async()=>{
 const messages=[];const controller=new AbortController();
 const progress=progressStream({_meta:{progressToken:'call-1'},signal:controller.signal,sendNotification:async n=>messages.push(n)});
 progress.update({liveText:'a'});progress.update({liveText:'ab'});await progress.close();progress.update({liveText:'late'});
 assert.equal(messages.length,1);assert.equal(messages[0].params.progressToken,'call-1');assert.equal(JSON.parse(messages[0].params.message).liveText,'ab');
 const cancelled=progressStream({_meta:{progressToken:'call-2'},signal:controller.signal,sendNotification:async n=>messages.push(n)});
 cancelled.update({liveText:'late'});controller.abort();await cancelled.close();assert.equal(messages.length,1);
});
test('concurrent stages retain separate live output and ignore callbacks after completion',async()=>{
 const events=[],callbacks=[];
 await orchestrate({prompt:'hello',messages:[],root:'/tmp',mode:'normal',web:false,write:false,signal:new AbortController().signal,emit:e=>events.push(e),call:async(_tool,args,_signal,onProgress)=>{
  callbacks.push(onProgress);onProgress({liveText:args.provider+' partial',activities:[]});await new Promise(r=>setTimeout(r,5));return{text:args.provider+' final'};
 }});
 assert.ok(events.some(e=>e.provider==='claude'&&e.liveText==='claude partial'&&e.status==='running'));
 assert.ok(events.some(e=>e.provider==='codex'&&e.liveText==='codex partial'&&e.status==='running'));
 const count=events.length;callbacks.forEach(fn=>fn({liveText:'late',activities:[]}));assert.equal(events.length,count);
});
