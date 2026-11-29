const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
app.setName('Tandem');
let win, client, transport, state, active, stateFile;
let orchestrate, resumableRun, approvedPlan, normalizeSettings, parsePlan, planTasks;
let mutation = false;
let saveQueue = Promise.resolve();
const empty = () => ({ conversations: [], workspace: '', settings: { web: true, mode: 'normal', workMode: 'chat', write: false } });
async function persist() {
  const json = JSON.stringify(state, null, 2);
  saveQueue = saveQueue.catch(() => {}).then(async () => { await fs.writeFile(stateFile + '.tmp', json, { mode: 0o600 }); await fs.rename(stateFile + '.tmp', stateFile); });
  await saveQueue;
}
async function call(name, args, signal, onProgress) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 660000, signal, ...(onProgress ? { onprogress: progress => {
    if (signal?.aborted) return;
    try { const value = JSON.parse(progress.message); if (typeof value.liveText === 'string' && Array.isArray(value.activities)) onProgress({liveText:value.liveText, activities:value.activities, streamTruncated:value.streamTruncated===true, lastOutputAt:value.lastOutputAt}); } catch {}
  } } : {}) });
  const text = result.content?.filter(x => x.type === 'text').map(x => x.text).join('\n');
  if (result.isError) throw new Error(text || 'MCP tool failed');
  return JSON.parse(text);
}
async function connect() {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const paths = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH || ''];
  try { const versions = await fs.readdir(path.join(os.homedir(), '.nvm/versions/node')); paths.unshift(...versions.sort((a,b) => b.localeCompare(a, undefined, { numeric: true })).map(v => path.join(os.homedir(), '.nvm/versions/node', v, 'bin'))); } catch {}
  const env = Object.fromEntries(Object.entries(process.env).filter(([,v]) => typeof v === 'string'));
  transport = new StdioClientTransport({ command: process.execPath, args: [path.join(__dirname, '../mcp/server.mjs')], env: { ...env, ELECTRON_RUN_AS_NODE: '1', TANDEM_CHECKPOINT_DIR: path.join(app.getPath('userData'), 'checkpoints'), PATH: paths.join(path.delimiter) }, stderr: 'pipe' });
  client = new Client({ name: 'tandem-desktop', version: '0.1.0' });
  await client.connect(transport);
  await client.listTools();
}
const broadcast = data => { if (win && !win.isDestroyed()) win.webContents.send('tandem:event', data); };
function register() {
  const handle = (name, fn) => ipcMain.handle(`tandem:${name}`, (event, ...args) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw new Error('Untrusted sender');
    return fn(...args);
  });
  handle('state', () => state);
  handle('status', () => call('agent_status', {}));
  handle('new', async () => { const chat = { id: randomUUID(), title: 'New conversation', created: new Date().toISOString(), messages: [] }; state.conversations.unshift(chat); await persist(); return chat; });
  handle('delete', async id => {
    if (mutation || active?.id === id) throw new Error('Stop this conversation before deleting it.');
    mutation = true;
    try {
      const deleting = state.conversations.find(c => c.id === id);
      const isolated=[...new Map((deleting?.messages || []).filter(m=>m.run?.isolation).map(m=>[m.run.isolation.id,m.run])).values()];
      if(isolated.length){const answer=await dialog.showMessageBox(win,{type:'warning',buttons:['Cancel','Delete conversation and worktrees'],defaultId:0,cancelId:0,message:'Delete this conversation and its isolated work?',detail:'Unapplied changes in these worktrees will be permanently removed. Your original workspace will be kept.'});if(answer.response!==1)return state;}
      for (const m of deleting?.messages || []) {
        const checkpoints = [{id:m.run?.checkpointId || m.run?.review?.checkpointId,root:m.run?.executionRoot || m.run?.root},...(m.run?.tasks || []).map(t=>({id:t.checkpointId,root:t.worktree?.path || m.run.executionRoot}))].filter(c=>c.id);
        for(const checkpoint of checkpoints) await call('workspace_review', { action: 'discard', root:checkpoint.root, snapshotId:checkpoint.id });
      }
      for(const run of isolated) await call('workspace_isolation',{root:run.root,action:'discard',id:run.isolation.id});
      state.conversations = state.conversations.filter(c => c.id !== id); await persist(); return state;
    } finally { mutation = false; }
  });
  handle('settings', async settings => { if (active || mutation) throw new Error('Wait for this run to finish before changing modes.'); state.settings = normalizeSettings(settings); await persist(); return state.settings; });
  handle('folder', async () => { if (active || mutation) throw new Error('Stop the current task before changing folders.'); const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: 'Choose a trusted workspace' }); if (!result.canceled) { state.workspace = await fs.realpath(result.filePaths[0]); await persist(); } return state.workspace; });
  handle('reveal', () => { if (state.workspace) shell.showItemInFolder(state.workspace); });
  handle('workspace', async (tool, args = {}) => {
    if (!['workspace_list','workspace_read','workspace_write','workspace_diff','workspace_command'].includes(tool)) throw new Error('Unsupported tool');
    if (!state.workspace) throw new Error('Open a workspace folder first.');
    if (state.settings.workMode === 'plan' && ['workspace_write','workspace_command'].includes(tool)) throw new Error('Plan mode is read-only. Switch to Chat to edit files or run a command.');
    if (active && ['workspace_write','workspace_command'].includes(tool)) throw new Error('Wait for the agent task to finish before changing workspace files.');
    const writes = ['workspace_write','workspace_command'].includes(tool);
    if (writes && mutation) throw new Error('Another workspace operation is running.');
    if (writes) mutation = true;
    try {
    if (tool === 'workspace_command') {
      const approval = await dialog.showMessageBox(win, { type: 'question', buttons: ['Cancel', 'Run command'], defaultId: 0, cancelId: 0, message: 'Run this local command?', detail: `${args.command}\n\nWorking folder: ${state.workspace}\nCommands run with your Mac user permissions.` });
      if (approval.response !== 1) throw new Error('Command cancelled.');
    }
    return await call(tool, { ...args, root: state.workspace });
    } finally { if (writes) mutation = false; }
  });
  handle('restore', async ({ checkpointId, files }) => {
    if (active || mutation) throw new Error('Wait for the current workspace operation to finish.');
    const message = state.conversations.flatMap(c => c.messages).find(m => m.run?.review?.checkpointId === checkpointId || m.run?.tasks?.some(t=>t.review?.checkpointId===checkpointId));
    const task=message?.run?.tasks?.find(t=>t.review?.checkpointId===checkpointId);
    const review = task?.review || message?.run?.review;
    if(task && state.conversations.flatMap(c=>c.messages).some(m=>m.run?.isolation?.id===message.run.isolation.id && m.run?.tasks?.some(t=>t.id===task.id && t.integrated)))throw new Error('This task was integrated. Restore from the combined run review.');
    if (!review || message.run.root !== state.workspace) throw new Error('Open this run’s original workspace before restoring.');
    if(message.run.isolation && state.conversations.flatMap(c=>c.messages).some(m=>m.run?.isolation?.id===message.run.isolation.id && m.run.isolation.status!=='ready'))throw new Error('This isolated build has entered Apply. Its review is now frozen.');
    if (!Array.isArray(files) || !files.length || files.some(name => !review.files.some(f => f.path === name && f.restorable))) throw new Error('Select supported files from this run.');
    mutation = true;
    try {
      const approval = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Cancel','Restore selected files'], defaultId: 0, cancelId: 0,
        message: `Restore ${files.length} selected file(s) to their pre-run state?`,
        detail: `${message.run.isolation ? 'This restores files in the isolated worktree only.\n\n' : ''}${files.map(name => `${review.files.find(f => f.path === name).status === 'added' ? 'Remove added file' : 'Restore prior content'}: ${name}`).join('\n')}\n\nEarlier edits are preserved. Files changed after the run are skipped. Git staging is unchanged. This does not undo commands or external side effects.` });
      if (approval.response !== 1) return { state, results: [], cancelled: true };
      const result = await call('workspace_restore', { root: review.root, snapshotId: checkpointId, files });
      for (const item of result.results) { const file = review.files.find(f => f.path === item.path); if (item.status === 'restored') file.restoredAt = item.restoredAt; }
      await persist();
      return { state, ...result };
    } finally { mutation = false; }
  });
  handle('isolation', async ({runId,action,choices})=>{
    if(active||mutation)throw new Error('Wait for the current workspace operation to finish.');
    if(!['review','apply','resolve'].includes(action))throw new Error('Unsupported isolation action.');
    const chat=state.conversations.find(c=>c.messages.some(m=>m.run?.id===runId));
    const run=chat?.messages.find(m=>m.run?.id===runId)?.run;
    if(!run?.isolation || run.root!==state.workspace)throw new Error('Open this build’s original workspace.');
    if(chat.messages.filter(m=>m.run?.isolation?.id===run.isolation.id).at(-1)?.run!==run)throw new Error('Use the latest attempt’s isolated review.');
    mutation=true;
    try{
      if(action==='resolve'){
        const result=await call('workspace_isolation',{root:run.root,id:run.isolation.id,action:'collect',choices});
        for(const task of run.tasks || [])if(result.integrated?.includes(task.id)){task.integrated=true;if(task.review){delete task.review.checkpointId;for(const f of task.review.files || [])f.restorable=false;}}
        run.isolation.review=await call('workspace_isolation',{root:run.root,id:run.isolation.id,action:'review'});
        if(result.conflicts.length)throw new Error('Choose a version for each supported conflict.');
      }else if(action==='review'){
        if(run.tasks?.length){const result=await call('workspace_isolation',{root:run.root,id:run.isolation.id,action:'collect',taskIds:[]});for(const task of run.tasks)if(result.integrated?.includes(task.id)){task.integrated=true;if(task.review){delete task.review.checkpointId;for(const f of task.review.files || [])f.restorable=false;}}}
        run.isolation.review=await call('workspace_isolation',{root:run.root,action:'review',id:run.isolation.id});run.isolation.status='ready';}
      else {
        const review=run.isolation.review;if(!review)throw new Error('Review the isolated changes first.');
        const answer=await dialog.showMessageBox(win,{type:'question',buttons:['Cancel','Apply reviewed changes'],defaultId:0,cancelId:0,message:`Apply ${review.files.length} reviewed file change(s) to your workspace?`,detail:`${run.root}\n\nFiles changed since isolation began will be skipped. Other files may still apply. Git staging is unchanged. Applying ends resume for this isolated build.`});
        if(answer.response!==1)return state;
        run.isolation.status='applying';await persist();
        const result=await call('workspace_isolation',{root:run.root,action:'apply',id:run.isolation.id,reviewId:review.reviewId});
        run.isolation.status=result.status;run.isolation.results=result.results;
      }
      await persist();return state;
    }finally{mutation=false;}
  });
  handle('stop', () => active?.controller.abort());
  handle('send', async ({ id, prompt, planId, resumeRunId }) => {
    if (active || mutation) throw new Error('Another workspace operation is running.');
    const chat = state.conversations.find(c => c.id === id);
    if (!chat) throw new Error('Conversation not found.');
    if (!state.workspace) throw new Error('Open a trusted workspace folder first.');
    // The renderer submits only an ID. Scope, version and workspace come from saved state.
    if (planId && resumeRunId) throw new Error('Choose Build or Resume.');
    const resume = resumeRunId ? resumableRun(chat, resumeRunId, state.workspace) : null;
    const plan = resume?.plan || (planId ? approvedPlan(chat, planId, state.workspace) : null);
    if (plan) prompt = `${resume ? 'Resume' : 'Build'} plan v${plan.version}: ${plan.request}`;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 100000) throw new Error('Enter a prompt under 100,000 characters.');
    const previous = [...chat.messages];
    const settings = normalizeSettings(state.settings);
    if (plan) { settings.workMode = 'chat'; settings.write = true; }
    const root = state.workspace;
    let executionRoot=root;
    const controller = new AbortController();
    const run = { resumedFrom: resume?.run.id, tasks: resume ? structuredClone(resume.tasks) : plan ? planTasks(plan).map(t=>({...t,status:'pending',tests:t.checks.map(command=>({command,status:'not_observed'})),commands:[]})) : undefined, root, id: randomUUID(), kind: plan ? 'build' : settings.workMode, status: 'running', startedAt: new Date().toISOString(), stages: [], planId: plan?.id };
    const response = { id: randomUUID(), role: 'assistant', text: '', stages: run.stages, mode: settings.mode, run };
    active = { id, controller };
    if (plan) plan.status = 'building';
    chat.messages.push({ id: randomUUID(), role: 'user', text: prompt }, response);
    if (chat.title === 'New conversation') chat.title = prompt.replace(/\s+/g, ' ').slice(0, 55);
    let snapshotId, lastProgressSave = 0;
    try {
      await persist();
      for(const task of run.tasks || []) broadcast({type:'task',task,runId:run.id,conversationId:id});
      if(settings.write) {
        broadcast({type:'activity',text:'Preparing an isolated Git worktree',conversationId:id});
        run.isolation=await call('workspace_isolation',{root,action:resume?'open':'create',id:resume?.run.isolation?.id});
        executionRoot=run.isolation.path;run.executionRoot=executionRoot;await persist();
      }
      if (settings.write) {
        broadcast({ type: 'activity', text: 'Capturing the starting files for change review', conversationId: id });
        try { snapshotId = (await call('workspace_review', { root:executionRoot, action: 'start' }, controller.signal)).snapshotId; run.checkpointId = snapshotId; await persist(); }
        catch (e) { run.review = { root, error: e.message }; }
      }
      response.text = await orchestrate({ prompt, messages: previous, root:executionRoot, sourceRoot:root, ...settings, plan, resumeTasks: resume?.tasks, isolation:run.isolation, signal: controller.signal, call, emit: e => {
        const event = { ...e, runId: run.id };
        if(e.type==='task') {
          const index=run.tasks.findIndex(t=>t.id===e.task.id);
          const important=index<0 || run.tasks[index].status!==e.task.status || run.tasks[index].checkpointId!==e.task.checkpointId || run.tasks[index].worktree?.id!==e.task.worktree?.id;
          if(index>=0) run.tasks[index]=e.task; else run.tasks.push(e.task);
          broadcast({...event,conversationId:id});
          if(e.task.status!=='running' || Date.now()-lastProgressSave>=1000 || important) {lastProgressSave=Date.now();void persist().catch(()=>{});}
          return;
        }
        const index = run.stages.findIndex(s => s.id === e.id);
        if (index < 0) run.stages.push(event); else run.stages[index] = event;
        broadcast({ ...event, conversationId: id });
        if (e.status !== 'running' || !e.lastOutputAt || Date.now()-lastProgressSave >= 1000) { lastProgressSave = Date.now(); void persist().catch(() => {}); }
      } });
      if (controller.signal.aborted) throw new Error('Cancelled');
      run.status = 'complete';
      if (settings.workMode === 'plan') {
        const parsed=parsePlan(response.text);response.text=parsed.text;
        response.plan = { id: randomUUID(), version: 1 + chat.messages.filter(m => m.plan).length, root, request: prompt, text: parsed.text, tasks:parsed.tasks, status: 'ready' };
      }
      if (plan) plan.status = 'built';
    } catch (e) {
      run.status = controller.signal.aborted ? 'cancelled' : 'failed';
      response.text = controller.signal.aborted ? 'Stopped. Any workspace changes already made remain on disk; review them before continuing.' : e.message;
      response.error = true;
      if (plan) plan.status = run.status;
    } finally {
      for(const task of run.tasks || []) if(task.status==='running') {task.status=run.status==='cancelled'?'cancelled':'interrupted';task.finishedAt=Date.now();}
      for (const stage of run.stages) if (['queued','running'].includes(stage.status)) { stage.status = run.status === 'cancelled' ? 'cancelled' : 'skipped'; stage.finishedAt = Date.now(); }
      if (snapshotId) {
        broadcast({ type: 'activity', text: 'Preparing the file changes for review', conversationId: id });
        try { run.review = await call('workspace_review', { root:executionRoot, action: 'finish', snapshotId }); if(resume) run.review.note = 'Changes from this resume attempt only. Restore returns selected files to the start of this attempt, preserving prior attempts. ' + (run.review.note || ''); }
        catch (e) { run.review = { root, error: e.message }; }
      }
      if(run.isolation){
        if(run.review)run.review.note='Isolated worktree only; your original workspace is unchanged. '+(run.review.note || '');
        try{run.isolation.review=await call('workspace_isolation',{root,action:'review',id:run.isolation.id});}catch(e){run.isolation.error=e.message;}
      }
      run.finishedAt = new Date().toISOString();
      active = null; await persist(); broadcast({ type: 'done', conversationId: id });
    }
    return state;
  });
  handle('pdf', async ({ title, text }) => {
    if (typeof text !== 'string' || text.length > 1_000_000) throw new Error('Invalid report');
    const result = await dialog.showSaveDialog(win, { defaultPath: `${String(title).replace(/[^a-zA-Z0-9 -]/g, '').slice(0,80) || 'Report'}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (result.canceled) return null;
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { default: Markdown } = await import('react-markdown');
    const { default: gfm } = await import('remark-gfm');
    const html = renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [gfm], children: text }));
    const print = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: `tandem-print-${randomUUID()}` } });
    try {
      print.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
      await print.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{font:12px/1.65 -apple-system,Arial;color:#181818;padding:20px}h1{font-size:26px}h2{font-size:20px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f4f4;padding:12px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:6px}a{color:#195f71}img{display:none}p,li{orphans:3;widows:3}</style>${html}`));
      await fs.writeFile(result.filePath, await print.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: .5, bottom: .5, left: .5, right: .5 } }));
      return result.filePath;
    } finally { print.destroy(); }
  });
}
app.whenReady().then(async () => {
  if (!app.commandLine.hasSwitch('user-data-dir')) {
    const { migrateHistory } = require('./history.cjs');
    await migrateHistory(app.getPath('userData'), ['NexusLink', 'nexuslink'].map(name => path.join(app.getPath('appData'), name)));
  }
  stateFile = path.join(app.getPath('userData'), 'history.json');
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  try { state = JSON.parse(await fs.readFile(stateFile, 'utf8')); if (!Array.isArray(state.conversations)) throw new Error('Invalid history'); }
  catch (e) { if (e.code !== 'ENOENT') { await fs.copyFile(stateFile, stateFile + `.backup-${Date.now()}`).catch(() => {}); } state = empty(); }
  // Write access is always opt-in again after restarting.
  const workflow = await import('./workflow.mjs');
  ({ approvedPlan, resumableRun, normalizeSettings } = workflow);
  ({ orchestrate } = await import('./orchestrator.mjs'));
  ({parsePlan,planTasks}=await import('./tasks.mjs'));
  const { recoverRuns } = workflow;
  state.settings = normalizeSettings(state.settings);
  state.settings.write = false;
  recoverRuns(state);
  await persist();
  register();
  await connect();
  win = new BrowserWindow({ width: 1440, height: 940, minWidth: 760, minHeight: 600, title: 'Tandem', titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 20, y: 18 }, backgroundColor: '#f1f4f4', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  await win.loadFile(path.join(__dirname, '../dist/index.html'));
}).catch(error => { dialog.showErrorBox('Tandem could not start', error.stack || error.message); app.quit(); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { active?.controller.abort(); client?.close().catch(() => {}); });
