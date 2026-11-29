import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const children = new Set();
export function terminateProcesses() {
  for (const child of children) { try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGTERM'); } catch {} }
}

export async function waitForProcesses(root) {
 const pending=()=>[...children].some(child=>!root || child.tandemCwd===root);
 const deadline = Date.now() + 5000;
 while (pending() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
 if (pending()) throw new Error('Processes are still stopping. Review the working tree after they exit.');
}

export async function within(root, relative = '.') {
  const base = await fs.realpath(root);
  const resolved = await fs.realpath(path.resolve(base, relative));
  if (resolved !== base && !resolved.startsWith(base + path.sep)) throw new Error('Path is outside the selected workspace.');
  return resolved;
}
export function runProcess(command, args, { cwd, input, signal, timeout = 600_000, maxBytes = 8_000_000, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, NO_COLOR: '1' };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    child.tandemCwd=cwd;children.add(child);
    child.once('close', () => children.delete(child));
    let stdout = '', stderr = '', done = false, pending = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    const lines = chunk => {
      if (!onLine) return;
      pending += chunk;
      let end;
      while ((end = pending.indexOf('\n')) >= 0) { const line = pending.slice(0,end); pending = pending.slice(end+1); onLine(line); }
    };
    const stop = () => {
      try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGTERM'); } catch {}
      const force = setTimeout(() => { if (children.has(child)) { try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGKILL'); } catch {} } }, 1500);
      force.unref();
    };
    const finish = (error, value) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); error ? reject(error) : resolve(value); };
    const abort = () => { stop(); finish(new Error('Cancelled')); };
    const timer = setTimeout(() => { stop(); finish(new Error('Process timed out.')); }, timeout);
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', error => finish(new Error(`Could not start ${command}: ${error.message}`)));
    child.stdout.on('data', chunk => { if(done)return; stdout += chunk; if (stdout.length > maxBytes) { stop(); finish(new Error('Output exceeded the size limit.')); return; } try {lines(chunk);} catch(e) {stop();finish(e);} });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-16000); });
    child.on('close', code => { if(done)return; try {if(pending && onLine)onLine(pending);} catch(e) {finish(e);return;} finish(null, { code, stdout, stderr }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
    if (signal?.aborted) abort();
  });
}
export function extractAnswer(provider, output) {
  const events = output.split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  if (provider === 'claude') {
    const result = events.findLast(e => e.type === 'result');
    if (result?.is_error) throw new Error(result.result || result.errors?.join('\n') || 'Claude failed.');
    if (result?.result) return result.result;
  } else {
    const failure = events.find(e => e.type === 'turn.failed' || e.type === 'error');
    if (failure) throw new Error(failure.error?.message || failure.message || 'Codex failed.');
    const answers = events.filter(e => e.type === 'item.completed' && e.item?.type === 'agent_message').map(e => e.item.text);
    if (answers.length) return answers.join('\n\n');
  }
  throw new Error(`${provider} returned no answer. Check CLI authentication and version.`);
}
export function agentArgs(provider, { web = false, write = false } = {}) {
  if (provider === 'claude') {
    const tools = ['Read', 'Glob', 'Grep', ...(web ? ['WebSearch', 'WebFetch'] : [])].join(',');
    return ['--print', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--restricted', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--tools', tools, '--allowedTools', tools];
  }
  return [...(web ? ['--search'] : []), '-a', 'never', 'exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--sandbox', write ? 'workspace-write' : 'read-only', '-'];
}
