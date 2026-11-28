// Only public answer text and selected tool fields cross the UI boundary.
// Reasoning/thinking, raw initialization payloads, credentials and tool arguments are not forwarded.
const clean = value => typeof value === 'string' ? value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '') : '';
export function createStream(provider, emit) {
 const messages = new Map(), activities = new Map();
 let messageId = 'initial', serial = 0, truncated = false;
 const limit = 120_000;
 function message(id,text,append=false) {
  const value = (append ? messages.get(id) || '' : '') + clean(text);
  if(value.length>limit) truncated=true;
  messages.set(id,value.slice(-limit));
  while(messages.size>100) {messages.delete(messages.keys().next().value);truncated=true;}
 }
 function activity(id,title,status,output,extra={}) {
  const text=clean(output);
  if(text.length>12000) truncated=true;
  activities.set(id,{id,title:clean(title).slice(0,1000),status,output:text.slice(-12000),...extra});
  while(activities.size>30) {activities.delete(activities.keys().next().value);truncated=true;}
 }
 function snapshot() {
  const text=[...messages.values()].join('\n\n');
  if(text.length>limit) truncated=true;
  emit({liveText:text.slice(-limit),activities:[...activities.values()],streamTruncated:truncated,lastOutputAt:Date.now()});
 }
 function tool(block) {
  if(!block.id || block.type!=='tool_use') return;
  const detail=block.input?.file_path || block.input?.path || block.input?.pattern || block.input?.query;
  activity(block.id,`${block.name || 'Tool'}${typeof detail === 'string' ? ` · ${detail}` : ''}`,'running');
 }
 return line => {
  let event; try {event=JSON.parse(line);} catch {return;}
  let changed=false;
  if(provider==='claude') {
   const e=event.type==='stream_event' ? event.event : null;
   if(e?.type==='message_start') {messageId=e.message?.id || `message-${++serial}`;return;}
   if(e?.type==='content_block_start') {
    if(e.content_block?.type==='text') {message(`${messageId}:${e.index}`,e.content_block.text);changed=true;}
    if(e.content_block?.type==='tool_use') {tool(e.content_block);changed=true;}
   }
   if(e?.type==='content_block_delta' && e.delta?.type==='text_delta') {message(`${messageId}:${e.index}`,e.delta.text,true);changed=true;}
   if(event.type==='assistant') {
    const id=event.message?.id || messageId;
    for(const [index,block] of (event.message?.content || []).entries()) {
     if(block.type==='text') {message(`${id}:${index}`,block.text);changed=true;}
     if(block.type==='tool_use') {tool(block);changed=true;}
    }
   }
   if(event.type==='user') for(const block of event.message?.content || []) {
    if(block.type==='tool_result' && activities.has(block.tool_use_id)) {
     const previous=activities.get(block.tool_use_id);
     activity(block.tool_use_id,previous.title,block.is_error?'failed':'complete');changed=true;
    }
   }
   if(event.type==='result' && !event.is_error && typeof event.result==='string') {messages.clear();message('result',event.result);changed=true;}
  } else if(['item.started','item.updated','item.completed'].includes(event.type)) {
   const item=event.item;
   if(!item || typeof item.id!=='string') return;
   const status=item.status==='failed' ? 'failed' : event.type==='item.completed' ? 'complete' : 'running';
   if(item.type==='agent_message') {message(item.id,item.text);changed=true;}
   if(item.type==='command_execution') {activity(item.id,`Command · ${item.command || ''}${Number.isInteger(item.exit_code)?` · exit ${item.exit_code}`:''}`,status,item.aggregated_output,{kind:'command',command:clean(item.command).slice(0,4000),exitCode:Number.isInteger(item.exit_code)?item.exit_code:undefined});changed=true;}
   if(item.type==='file_change') {activity(item.id,'File changes',status,(item.changes || []).map(c=>`${c.kind}: ${c.path}`).join('\n'));changed=true;}
   if(item.type==='web_search') {activity(item.id,`Web search · ${item.query || ''}`,status);changed=true;}
   if(item.type==='mcp_tool_call') {activity(item.id,`Tool · ${item.server || ''}/${item.tool || ''}`,status);changed=true;}
  }
  if(changed) snapshot();
 };
}

// Cumulative snapshots keep transport and UI updates bounded, without dropping the final batch.
export function progressStream(context) {
 let latest, timer, queued=Promise.resolve(), count=0, closed=false;
 const token=context._meta?.progressToken;
 function flush() {
  clearTimeout(timer);timer=undefined;
  if(!latest || token===undefined || context.signal.aborted) {latest=undefined;return queued;}
  const message=JSON.stringify(latest);latest=undefined;
  queued=queued.then(()=>context.sendNotification({method:'notifications/progress',params:{progressToken:token,progress:++count,message}})).catch(()=>{});
  return queued;
 }
 return {
  update(value) {if(closed || context.signal.aborted || token===undefined)return;latest=value;if(!timer)timer=setTimeout(flush,100);},
  async close() {closed=true;await flush();}
 };
}
