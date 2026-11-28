import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { usePanelResize } from './usePanelResize';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ArrowUp, ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, CircleStop, Code2, Copy, Download, FileCode2, FileText, Folder, FolderOpen, GitCompareArrows, Globe, Link2, LoaderCircle, MessageSquare, PanelRight, Plus, RefreshCw, Search, Settings2, Terminal, Trash2, X } from 'lucide-react';
import type { Chat, Entry, Stage, State, Status, Plan, Review, RestoreResult } from './types';
const initial: State = { conversations: [], workspace: '', settings: { web: true, write: false, mode: 'normal' } };
const api = window.tandem;
const nameOf = (path: string) => path.split('/').filter(Boolean).at(-1) || 'No folder selected';
const markdown = (text: string) => <Markdown remarkPlugins={[remarkGfm]} components={{ a: props => <a {...props} target="_blank" rel="noreferrer" />, img: () => <span>[Remote image omitted]</span> }}>{text}</Markdown>;
const brandMark = new URL('../assets/logo.svg', import.meta.url).href;
function Mark({ small = false }: { small?: boolean }) { return <span className={`mark ${small ? 'small' : ''}`} aria-hidden="true"><img src={brandMark} alt="" /></span>; }
function LiveText({ text, className }: { text: string; className: string }) {
 const element = useRef<HTMLPreElement>(null);
 const [following, setFollowing] = useState(true);
 useEffect(() => { if (following && element.current) element.current.scrollTop = element.current.scrollHeight; }, [text, following]);
 return <><pre ref={element} className={className} onScroll={e => { const el=e.currentTarget; setFollowing(el.scrollHeight-el.scrollTop-el.clientHeight < 32); }}>{text}</pre>{!following && <button className="follow-output" onClick={() => setFollowing(true)}>Follow latest output</button>}</>;
}
function StageList({ stages }: { stages: Stage[] }) {
 return <div className="stages">{stages.map((s,i) => <details key={s.id || `${s.provider}-${s.stage}-${i}`} open={s.status === 'running' ? true : undefined}>
  <summary><span className={`stage-icon ${s.status}`}>{s.status === 'running' ? <LoaderCircle className="spin" /> : s.status === 'error' ? <X /> : s.status === 'complete' ? <Check /> : <span>·</span>}</span><span className="provider">{s.provider === 'claude' ? 'Claude' : 'Codex'}</span><span>{s.stage}</span><small className="stage-status">{s.status}{s.startedAt && s.finishedAt ? ` · ${Math.max(1,Math.round((s.finishedAt-s.startedAt)/1000))}s` : ''}</small><ChevronDown /></summary>
  <div className="agent-output" aria-label={`${s.provider === 'claude' ? 'Claude' : 'Codex'} ${s.stage} output`}>
   {s.status === 'running' && !s.liveText && !s.activities?.length && <p className="stream-caption">Waiting for CLI output…</p>}
   {s.liveText && s.status !== 'complete' && <><p className="stream-caption">{s.status === 'running' ? 'Live response' : 'Partial response · not completed'}</p><LiveText className="live-text" text={s.liveText.slice(-24000)} />{s.liveText.length > 24000 && <p className="stream-caption">Showing the most recent response text.</p>}</>}
   {s.activities?.map(item => <details className="tool-activity" key={item.id} open={item.status === 'running' ? true : undefined}><summary><span>{item.title}</span><small>{s.status !== 'running' && item.status === 'running' ? 'outcome unavailable' : item.status}</small></summary>{item.output && <LiveText className="tool-output" text={item.output} />}</details>)}
   {s.streamTruncated && <p className="stream-caption">Live history was shortened to stay within display limits.</p>}
  </div>
  {s.text && <div className="stage-content prose">{markdown(s.text)}</div>}
 </details>)}</div>;
}
function RunProgress({ stages, activity }: { stages: Stage[]; activity: string }) {
 const [seconds, setSeconds] = useState(0);
 useEffect(() => { const start = Date.now(); const timer = window.setInterval(() => setSeconds(Math.floor((Date.now()-start)/1000)), 1000); return () => clearInterval(timer); }, []);
 const done = stages.filter(s => !['queued','running'].includes(s.status)).length;
 return <div className="run-progress" role="status"><strong>{activity || stages.filter(s => s.status === 'running').map(s => `${s.provider === 'claude' ? 'Claude' : 'Codex'}: ${s.stage}`).join(' · ') || 'Starting agents…'}</strong><span>{done} / {stages.length} stages settled · {seconds}s elapsed</span><progress aria-label="Run progress" max={Math.max(1,stages.length)} value={done} /></div>;
}
function ChangeReview({ review, disabled, onRestore }: { review: Review; disabled: boolean; onRestore: (files: string[]) => Promise<RestoreResult[]> }) {
 const [selected, setSelected] = useState<string[]>([]);
 const [results, setResults] = useState<RestoreResult[]>([]);
 async function restore() { const next = await onRestore(selected); setResults(next); setSelected(old => old.filter(name => !next.some(r => r.path === name && r.status === 'restored'))); }

 return <div className="run-review">{review.root && <p className="review-root">Workspace: {review.root}</p>}<p>{review.error || review.note}</p>{review.checkpointId ? <div className="restore-controls"><p>Select files to return to their state before this run. Added files will be removed. Later edits are checked before restoring.</p><button className="secondary" disabled={disabled || !selected.length} onClick={() => void restore()}>Restore selected files{selected.length ? ` (${selected.length})` : ''}</button></div> : review.files && <p>Restore is unavailable for this older run: it has no saved checkpoint.</p>}{results.length > 0 && <div className="restore-results" role="status">{results.map(r => <p key={r.path}><strong>{r.path}</strong>: {r.status === 'restored' ? r.error || 'Restored to pre-run state.' : r.error}</p>)}</div>}{Boolean(review.omitted || review.truncated) && <p role="status">Some content is omitted. {review.omitted || 0} files could not be fully inspected; large diffs may be omitted. Inspect the workspace for a full review.</p>}{review.files?.length === 0 && <p>No changes detected in the inspected files.</p>}{review.files?.map(f => <details key={f.path}><summary>{review.checkpointId && <input type="checkbox" aria-label={`Select ${f.path} for restore`} disabled={disabled || !f.restorable || Boolean(f.restoredAt)} checked={selected.includes(f.path)} onClick={e => e.stopPropagation()} onChange={e => setSelected(old => e.target.checked ? [...old,f.path] : old.filter(name => name !== f.path))} />}<strong>{f.path}</strong><span>{f.restoredAt ? 'restored' : f.status}</span></summary>{review.checkpointId && !f.restorable && <p>This file was not captured safely and cannot be restored automatically.</p>}{f.omitted ? <p>Content unavailable or too large. Inspect this file locally.</p> : f.diff ? <pre className="diff">{f.diff.split('\n').map((line,i) => <div key={i} className={line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : ''}>{line || ' '}</div>)}</pre> : <p>File metadata changed; text content is unchanged.</p>}</details>)}</div>;
}
export default function App() {
 const [state, setState] = useState<State>(initial);
 const [selected, setSelected] = useState('');
 const [query, setQuery] = useState('');
 const [prompt, setPrompt] = useState('');
 const [busy, setBusy] = useState(false);
 const [building, setBuilding] = useState(false);
 const [activity, setActivity] = useState('');
 const [review, setReview] = useState<Review | null>(null);
 const [stages, setStages] = useState<Stage[]>([]);
 const [status, setStatus] = useState<Status>({});
 const [connections, setConnections] = useState(false);
 const [error, setError] = useState('');
 const [notice, setNotice] = useState('');
 const preview = usePanelResize();
 const [panel, setPanel] = useState<'files' | 'changes' | 'report' | 'terminal' | null>(window.innerWidth < 1000 ? null : 'files');
 const [entries, setEntries] = useState<Entry[]>([]);
 const [directory, setDirectory] = useState('.');
 const [file, setFile] = useState('');
 const [original, setOriginal] = useState('');
 const [editing, setEditing] = useState('');
 const [diff, setDiff] = useState('');
 const [gitStatus, setGitStatus] = useState('');
 const [command, setCommand] = useState('');
 const [terminal, setTerminal] = useState('');
 const [toolBusy, setToolBusy] = useState(false);
 const [report, setReport] = useState('');
 const [navOpen, setNavOpen] = useState(false);
 const end = useRef<HTMLDivElement>(null);
 const composer = useRef<HTMLTextAreaElement>(null);
 useEffect(() => { const message = state.conversations.find(c => c.id === selected)?.messages.slice().reverse().find(m => m.role === 'assistant' && !m.error); setReport(message?.text || ''); setReview(null); setDiff(''); setGitStatus(''); }, [selected]);
 const chat = state.conversations.find(c => c.id === selected);
 const planning = state.settings.workMode === 'plan';
 const latestPlan = chat?.messages.filter(m => m.plan).at(-1)?.plan;
 const dirty = file && original !== editing;
 async function safe<T>(fn: () => Promise<T>): Promise<T | undefined> { setError(''); try { return await fn(); } catch (e) { setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(e)); } }
 useEffect(() => { if (!api) return; void safe(async () => { const s = await api.state(); setState(s); setSelected(s.conversations[0]?.id || ''); setStatus(await api.status()); }); return api.onEvent(event => { if (event.type === 'activity') setActivity(event.text || ''); if (event.type === 'stage') { setActivity(''); setStages(old => { const next = [...old]; const i = next.findIndex(s => s.provider === event.provider && s.stage === event.stage); if (i < 0) next.push(event); else next[i] = event; return next; }); } }); }, []);
 useEffect(() => { if (state.workspace) { setReview(null); setDiff(''); setGitStatus(''); setDirectory('.'); setFile(''); void loadFiles('.'); } }, [state.workspace]);
 useEffect(() => { if (chat?.messages.length || stages.length) end.current?.scrollIntoView({ behavior: 'smooth' }); }, [chat?.id, chat?.messages.length, stages.length]);
 useEffect(() => { const listener = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 'n') { e.preventDefault(); if (!busy) void newChat(); } if (e.key === 'Escape') { setConnections(false); setNavOpen(false); } }; window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener); }, [busy]);
 async function newChat() { if (!api) { setError('Launch the desktop app with npm run desktop to create conversations.'); return; } await safe(async () => { const c = await api.newChat(); setState(s => ({ ...s, conversations: [c, ...s.conversations] })); setSelected(c.id); setStages([]); setPrompt(''); setNavOpen(false); composer.current?.focus(); }); }
 async function chooseFolder() { if (!api) { setError('Folder access is available in the desktop app. Run npm run desktop.'); return; } if (dirty && !window.confirm('Discard the unsaved editor changes?')) return; await safe(async () => { const workspace = await api.folder(); setState(s => ({ ...s, workspace })); }); }
 async function loadFiles(dir = directory) { if (!api) return; await safe(async () => { const rows = await api.workspace<Entry[]>('workspace_list', { directory: dir }); setEntries(rows); setDirectory(dir); }); }
 async function openEntry(entry: Entry) { if (dirty && !window.confirm('Discard the unsaved editor changes?')) return; if (entry.directory) { setFile(''); await loadFiles(entry.path); } else await safe(async () => { const result = await api!.workspace('workspace_read', { file: entry.path }); setFile(entry.path); setOriginal(result.text); setEditing(result.text); }); }
 async function saveFile() { setToolBusy(true); await safe(async () => { const result = await api!.workspace('workspace_write', { file, previous: original, text: editing }); setOriginal(editing); setDiff(result.diff); setNotice('File saved. The saved diff is in Changes.'); }); setToolBusy(false); }
 async function refreshDiff() { setReview(null); if (!state.workspace) return; await safe(async () => { const result = await api!.workspace('workspace_diff'); setDiff(result.diff); setGitStatus(result.status); }); }
 async function updateSetting(patch: Partial<State['settings']>) { const settings = { ...state.settings, ...patch }; if (api) await safe(async () => { await api.settings(settings); setState(s => ({ ...s, settings })); }); else setState(s => ({ ...s, settings })); }
 async function send(plan?: Plan) {
  if ((!prompt.trim() && !plan) || busy) return;
  if (!api) { setError('This is the browser preview. Launch npm run desktop to connect the local MCP server.'); return; }
  if (!state.workspace) { await chooseFolder(); return; }
  if (dirty) { setError('Save or discard your editor changes before starting a run.'); return; }
  const text = plan ? `Build plan v${plan.version}: ${plan.request}` : prompt.trim();
  setBuilding(Boolean(plan)); setBusy(true); setStages([]); setActivity('Starting run…'); setError('');
  await safe(async () => {
   let current = chat;
   if (!current) { current = await api.newChat(); setSelected(current.id); setState(s => ({ ...s, conversations: [current!, ...s.conversations] })); }
   const id = current.id;
   setState(s => ({ ...s, conversations: s.conversations.map(c => c.id === id ? { ...c, title: c.title === 'New conversation' ? text.slice(0,55) : c.title, messages: [...c.messages, { id: 'pending', role: 'user', text }] } : c) }));
   setPrompt('');
   try { const next = await api.send({ id, prompt: text, planId: plan?.id }); setState(next); const reply = next.conversations.find(c => c.id === id)?.messages.at(-1); if (reply && !reply.error) setReport(reply.text); if (reply?.run?.review) { setReview(reply.run.review); setPanel('changes'); } }
   catch (e) { setState(await api.state()); setPrompt(text); throw e; }
  });
  setBusy(false); setStages([]); setActivity('');
 }
 async function restoreFiles(files: string[]): Promise<RestoreResult[]> {
  if (!api || !review?.checkpointId || busy || toolBusy) return [];
  if (dirty) { setError('Save or discard your editor changes before restoring files.'); return []; }
  setToolBusy(true);
  try {
   const result = await safe(() => api.restore({checkpointId:review.checkpointId!,files}));
   if (!result || result.cancelled) return [];
   setState(result.state);
   const updated = result.state.conversations.flatMap(c => c.messages).find(m => m.run?.review?.checkpointId === review.checkpointId)?.run?.review;
   if(updated) setReview(updated);
   if(result.results.some(r => r.status === 'restored')) { setFile(''); await loadFiles(); }
   return result.results;
  } finally {setToolBusy(false);}
 }
 async function exportPdf() { if (!report) return; if (!api) return; await safe(async () => { const result = await api.pdf({ title: chat?.title || 'Tandem report', text: report }); if (result) setNotice(`PDF saved to ${result}`); }); }
 const activeCount = Object.values(status).filter(s => s.installed).length;
 return <div className="app">
  <aside className={`sidebar ${navOpen ? 'open' : ''}`}>
   <div className="brand"><Mark small /><strong>Tandem</strong><span>Local</span></div>
   <button className="new-chat" onClick={newChat} disabled={busy}><Plus />New conversation<kbd>⌘ N</kbd></button>
   <label className="search"><Search /><input aria-label="Search conversations" placeholder="Search conversations" value={query} onChange={e => setQuery(e.target.value)} /></label>
   <div className="section-label">Conversations<span>{state.conversations.length}</span></div>
   <nav className="history">{state.conversations.filter(c => c.title.toLowerCase().includes(query.toLowerCase())).map(c => <div className={`history-row ${selected === c.id ? 'selected' : ''}`} key={c.id}><button disabled={busy} onClick={() => { setSelected(c.id); setStages([]); setNavOpen(false); }}><MessageSquare /><span>{c.title}</span></button><button className="delete-chat" aria-label={`Delete ${c.title}`} disabled={busy} onClick={() => { if (window.confirm('Delete this conversation from local history?')) void safe(async () => { const next = await api!.deleteChat(c.id); setState(next); if (selected === c.id) setSelected(next.conversations[0]?.id || ''); }); }}><Trash2 /></button></div>)}{!state.conversations.length && <p className="history-empty">Your conversations stay on this Mac.</p>}{query && !state.conversations.some(c => c.title.toLowerCase().includes(query.toLowerCase())) && <p className="history-empty">No matching conversations.</p>}</nav>
   <div className="sidebar-bottom"><button onClick={chooseFolder} disabled={busy}><FolderOpen /><span>{state.workspace ? nameOf(state.workspace) : 'Open a workspace'}<small>{state.workspace ? 'Local folder' : 'Files, code & reports'}</small></span><ChevronRight /></button><button onClick={() => setConnections(true)}><Settings2 /><span>Connections</span><span className="connection-count">{activeCount}/2</span></button><div className="local-caption"><span className="dot" />MCP transport · Local history</div></div>
  </aside>
  <header className="topbar"><button className="mobile-menu" aria-label="Toggle conversations" onClick={() => setNavOpen(!navOpen)}><MessageSquare /></button><span>Workspace</span><ChevronRight /><strong>{nameOf(state.workspace)}</strong><div className="top-actions"><button onClick={() => setConnections(true)}><span className={`dot ${activeCount === 2 ? 'connected' : ''}`} />{api ? `${activeCount} agents installed` : 'Browser preview'}</button><button title="Toggle workspace panel" aria-label="Toggle workspace panel" onClick={() => setPanel(panel ? null : 'files')}><PanelRight /></button></div></header>
  <main ref={preview.containerRef} className={`sheet ${panel ? 'with-panel' : ''} ${preview.resizing ? 'resizing-panel' : ''}`} style={{ '--preview-width': `${preview.width}px` } as CSSProperties}>
   <section className="conversation"><div className="conversation-heading"><h1>{chat?.title || 'New conversation'}</h1><span>Claude + Codex</span></div>
    <div className="message-scroll">
     {!chat?.messages.length && <div className="welcome"><Mark /><h2>Two perspectives.<br />One place to work.</h2><p>Think with Claude and Codex, then turn the answer into something real.</p><div className="agent-pair"><span><span className="agent-symbol">C</span>Claude</span><Link2 /><span><span className="agent-symbol">⌘</span>Codex</span></div><div className="suggestions">{[{ icon: Code2, title: 'Build something', text: 'Explore this workspace and propose a practical implementation plan for my app.' },{ icon: Search, title: 'Research a question', text: 'Research the latest developments in local AI coding tools. Compare approaches and include source links.' },{ icon: FileText, title: 'Write a report', text: 'Review this workspace and write a clear Markdown report covering its purpose, architecture, and next steps.' }].map(({ icon: Icon, title, text }) => <button key={title} onClick={() => { setPrompt(text); composer.current?.focus(); }}><Icon /><span>{title}</span><ArrowRight /></button>)}</div><p className="welcome-foot">Start with a trusted folder. Your agents work in its context.</p></div>}
     {chat?.messages.map(m => <article key={m.id} className={`message ${m.role} ${m.error ? 'failed' : ''}`}>{m.role === 'assistant' && <div className="assistant-label"><Mark small /><strong>Tandem</strong><span>{m.run?.kind === 'plan' ? 'Plan' : m.run?.kind === 'build' ? 'Build' : m.mode === 'deep' ? 'Deep reasoning' : 'Unified response'}{m.run && ` · ${m.run.status}`}</span></div>}{m.stages && m.stages.length > 0 && <details className="collaboration"><summary><Link2 />Agent collaboration<span>{m.stages.length} stages</span><ChevronDown /></summary><StageList stages={m.stages} /></details>}{m.plan && <div className="plan-card"><div><strong>Implementation plan · v{m.plan.version}</strong><span>{m.plan.status === 'ready' ? 'Awaiting your decision' : m.plan.status}</span></div><small>{m.plan.root}</small><p>Review the scope and acceptance checks below. Building lets Codex edit this workspace and run tests.</p>{m.plan.id !== latestPlan?.id && <small>Superseded by a newer plan.</small>}</div>}<div className="prose">{markdown(m.text)}</div>{m.plan && <div className="plan-actions"><button className="secondary" disabled={busy || m.plan.id !== latestPlan?.id || m.plan.status !== 'ready' || m.plan.root !== state.workspace} onClick={() => void send(m.plan)}>Build this plan<ArrowRight /></button><button disabled={busy} onClick={() => { void updateSetting({ workMode: 'plan', write: false }); setPrompt(`Revise plan v${m.plan!.version}: `); composer.current?.focus(); }}>Revise plan</button></div>}{m.run?.review && <button className="review-button" onClick={() => { setReview(m.run!.review!); setPanel('changes'); }}><GitCompareArrows />Review this run’s changes{m.run.review.files ? ` (${m.run.review.files.length})` : ' — unavailable'}</button>}{m.role === 'assistant' && !m.error && <div className="message-actions"><button onClick={() => { setReport(m.text); setPanel('report'); }}><FileText />Preview report</button><button aria-label="Copy response" onClick={() => void safe(async () => { await navigator.clipboard.writeText(m.text); setNotice('Response copied.'); })}><Copy /></button></div>}</article>)}
     {busy && <div className="working"><div className="assistant-label"><Mark small /><strong>{building ? 'Building approved plan' : planning ? 'Preparing a plan' : 'Working together'}</strong><span>via MCP</span></div><RunProgress stages={stages} activity={activity} /><StageList stages={stages} /><p className="muted">{stages.some(s => s.stage === 'Workspace execution') ? 'Codex is working in your folder. Review the changes when it finishes.' : planning ? 'Read-only planning. No build will start until you choose Build this plan.' : 'Live text and tool activity appear as the CLIs emit them. Expand a stage to inspect its output.'}</p></div>}<div ref={end} />
    </div>
    <div className="composer-area">{error && <div className="notice error" role="alert"><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError('')}><X /></button></div>}{notice && <div className="notice" role="status"><span>{notice}</span><button aria-label="Dismiss notification" onClick={() => setNotice('')}><X /></button></div>}
     <form className="composer" onSubmit={e => { e.preventDefault(); void send(); }}><textarea ref={composer} aria-label="Message Claude and Codex" placeholder="Ask, build, or explore with both agents…" value={prompt} onChange={e => setPrompt(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} rows={3} /><div className="work-mode" aria-label="Work mode"><button type="button" disabled={busy} aria-pressed={!planning} onClick={() => void updateSetting({ workMode: 'chat' })}>Chat</button><button type="button" disabled={busy} aria-pressed={planning} onClick={() => void updateSetting({ workMode: 'plan', write: false })}>Plan</button><span>{planning ? 'Read-only · review before building' : 'Ask or work in your folder'}</span></div><div className="composer-controls"><div className="mode-control"><button type="button" disabled={busy} className={state.settings.mode === 'normal' ? 'active' : ''} onClick={() => void updateSetting({ mode: 'normal' })}>Normal</button><button type="button" disabled={busy} className={state.settings.mode === 'deep' ? 'active' : ''} onClick={() => void updateSetting({ mode: 'deep' })}><Link2 />Deep reasoning</button></div><button type="button" className={`tool-toggle ${state.settings.web ? 'enabled' : ''}`} aria-pressed={state.settings.web} title="Allow agents to search the web" disabled={busy} onClick={() => void updateSetting({ web: !state.settings.web })}><Globe /><span>Web</span></button>{busy ? <button type="button" className="send" aria-label="Stop response" onClick={() => void api?.stop()}><CircleStop /></button> : <button type="submit" className="send" aria-label="Send message" disabled={!prompt.trim()}><ArrowUp /></button>}</div></form>
     <div className="composer-footer"><label><input type="checkbox" checked={!planning && state.settings.write} disabled={busy || planning} onChange={e => void updateSetting({ write: e.target.checked })} />Allow workspace changes</label><span>{planning ? 'Inspect → propose → plan → your decision' : state.settings.mode === 'deep' ? 'Independent answers → review → revision → synthesis' : 'Independent answers → unified response'}</span></div>
    </div>
   </section>
   {panel && <aside id="workspace-panel" className="workspace-panel"><div className="panel-resizer" {...preview.handleProps}><span /></div><div className="panel-tabs">{([{ id: 'files', icon: Folder, label: 'Files' }, { id: 'changes', icon: GitCompareArrows, label: 'Changes' }, { id: 'report', icon: FileText, label: 'Report' }, { id: 'terminal', icon: Terminal, label: 'Terminal' }] as const).map(({ id, icon: Icon, label }) => <button key={id} className={panel === id ? 'active' : ''} title={label} aria-label={label} onClick={() => { setPanel(id); if (id === 'changes') void refreshDiff(); }}><Icon /><span>{label}</span></button>)}</div>
    {panel === 'files' && <><div className="panel-heading"><span>{file || (directory === '.' ? 'Workspace files' : directory)}</span><button aria-label="Refresh files" disabled={!state.workspace} onClick={() => void loadFiles()}><RefreshCw /></button></div>{!state.workspace ? <div className="panel-empty"><FolderOpen /><h3>Your workspace, connected.</h3><p>Open a folder to browse files, edit code, and inspect what the agents change.</p><button className="secondary" onClick={chooseFolder}>Open folder<ArrowRight /></button></div> : file ? <div className="editor-wrap"><div className="editor-toolbar"><button onClick={() => { if (!dirty || window.confirm('Discard unsaved changes?')) setFile(''); }}><ArrowLeft />Files</button><span>{dirty ? 'Unsaved' : 'Saved'}</span><button disabled={!dirty || busy || toolBusy || planning} onClick={saveFile}>Save</button></div><textarea className="editor" aria-label={`Edit ${file}`} value={editing} spellCheck={false} onChange={e => setEditing(e.target.value)} /></div> : <div className="file-list">{directory !== '.' && <button onClick={() => void loadFiles(directory.split('/').slice(0,-1).join('/') || '.')}><ArrowLeft />Parent folder</button>}{entries.map(entry => <button key={entry.path} onClick={() => void openEntry(entry)}>{entry.directory ? <Folder /> : <FileCode2 />}<span>{entry.name}</span>{entry.directory && <ChevronRight />}</button>)}{!entries.length && <p className="muted">This folder is empty.</p>}<button className="reveal" onClick={() => void api?.reveal()}><FolderOpen />Show in Finder</button></div>}</>}
    {panel === 'changes' && <><div className="panel-heading"><span>{review ? 'Changes from this run' : 'Working tree'}</span><button aria-label="Refresh changes" onClick={refreshDiff}><RefreshCw /></button></div><div className="changes-body">{review ? <ChangeReview key={review.checkpointId || 'legacy'} review={review} disabled={busy || toolBusy || Boolean(dirty) || review.root !== state.workspace} onRestore={restoreFiles} /> : <>{gitStatus && <pre className="git-status">{gitStatus}</pre>}{diff ? <pre className="diff">{diff.split('\n').map((line,i) => <div key={i} className={line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : line.startsWith('@@') ? 'hunk' : ''}>{line || ' '}</div>)}</pre> : <div className="panel-empty"><GitCompareArrows /><h3>Changes will appear here.</h3><p>Tracked changes are compared with Git HEAD. Untracked files appear in the file status above.</p></div>}</>}</div></>}
    {panel === 'report' && <><div className="panel-heading"><span>Report preview</span><button disabled={!report || !api} onClick={exportPdf}><Download />PDF</button></div>{report ? <div className="report prose">{markdown(report)}</div> : <div className="panel-empty"><FileText /><h3>From answer to artifact.</h3><p>Preview any response as a report, then export a formatted PDF to your Mac.</p></div>}</>}
    {panel === 'terminal' && <><div className="panel-heading"><span>Local command</span><Terminal /></div><div className="terminal-body"><p>{planning ? 'Commands are disabled in Plan mode. Switch to Chat to run a command.' : 'Run a command in your selected folder. You’ll review it before execution.'}</p><form onSubmit={e => { e.preventDefault(); setToolBusy(true); void safe(async () => { const r = await api!.workspace('workspace_command', { command }); setTerminal(`$ ${command}\n${r.stdout}${r.stderr}\nExited ${r.code}`); }).finally(() => setToolBusy(false)); }}><textarea aria-label="Terminal command" placeholder="git status --short" value={command} onChange={e => setCommand(e.target.value)} /><button className="secondary" disabled={!command.trim() || !api || !state.workspace || toolBusy || busy || planning}>{toolBusy ? 'Running…' : 'Review & run'}<ArrowRight /></button></form><pre>{terminal || 'Command output will appear here.'}</pre></div></>}
    <div className="panel-footer"><span className="dot" />{state.workspace ? nameOf(state.workspace) : 'No workspace'}<span>Local MCP</span></div>
   </aside>}
  </main>
  {connections && <div className="modal-backdrop" onClick={() => setConnections(false)}><section className="modal" role="dialog" aria-modal="true" aria-label="Agent connections" onClick={e => e.stopPropagation()}><div className="modal-title"><h2>Agent connections</h2><button aria-label="Close connections" onClick={() => setConnections(false)}><X /></button></div><p>Tandem connects to local MCP adapters. Each adapter runs your installed CLI with its existing account login.</p>{['claude', 'codex'].map(provider => <div className="connection" key={provider}><div><strong>{provider === 'claude' ? 'Claude Code' : 'Codex'}</strong><span className={status[provider]?.installed ? 'installed' : ''}>{status[provider]?.installed ? 'CLI installed' : 'Not detected'}</span></div><code>{status[provider]?.version || (provider === 'claude' ? 'claude --version' : 'codex --version')}</code><p>Sign in from Terminal with <code>{provider === 'claude' ? 'claude auth login' : 'codex login'}</code>.</p></div>)}<p className="muted">Installation checks do not verify account access. A real prompt verifies the connection. Prompts and selected workspace context are sent to the providers; chat history is stored locally.</p><button className="secondary" onClick={() => void safe(async () => { if (api) setStatus(await api.status()); else throw new Error('Connection checks are available in the desktop app.'); })}><RefreshCw />Check connections</button></section></div>}
 </div>;
}
