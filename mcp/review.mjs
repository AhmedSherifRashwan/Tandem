import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createPatch } from 'diff';
import { runProcess, within } from './core.mjs';

// A bounded, read-only review baseline. Never touches the Git index or writes snapshots into the repo.
export async function capture(root) {
 const cwd = await within(root);
 const files = await runProcess('git', ['-c','core.fsmonitor=false','ls-files','-z','--cached','--others','--exclude-standard','--','.'], {cwd, timeout:20000});
 if (files.code) throw new Error('Run review requires a Git repository. Use Changes or inspect files manually.');
 const names = [...new Set(files.stdout.split('\0').filter(Boolean))].sort();
 if (names.length > 4000) throw new Error('Run review supports up to 4,000 tracked and non-ignored files. Inspect Changes manually.');
 const entries = Object.create(null); let budget = 16_000_000; let omitted = 0;
 for (const name of names) {
  const target = path.join(cwd, name);
  try {
   const stat = await fs.lstat(target);
   if (!stat.isFile() || stat.size > 1_000_000 || stat.size > budget) {
    entries[name] = { hash: `${stat.mode}:${stat.size}:${stat.mtimeMs}`, omitted: true }; omitted++; continue;
   }
   await within(cwd, name);
   const bytes = await fs.readFile(target); budget -= bytes.length;
   const binary = bytes.includes(0);
   entries[name] = { hash: createHash('sha256').update(bytes).update(String(stat.mode)).digest('hex'), text: binary ? undefined : bytes.toString('utf8'), omitted: binary };
   if (binary) omitted++;
  } catch (e) { if (e.code !== 'ENOENT') { entries[name] = {hash:'unreadable',omitted:true}; omitted++; } }
 }
 return { root: cwd, entries, omitted, capturedAt: new Date().toISOString() };
}
export function compare(before, after) {
 const files = []; let budget = 1_000_000; let truncated = false;
 for (const name of [...new Set([...Object.keys(before.entries), ...Object.keys(after.entries)])].sort()) {
  const a = before.entries[name], b = after.entries[name];
  if (a?.hash === b?.hash) continue;
  const status = !a ? 'added' : !b ? 'deleted' : 'modified';
  let diff = a?.omitted || b?.omitted ? '' : createPatch(name, a?.text || '', b?.text || '');
  const omitted = Boolean(a?.omitted || b?.omitted || diff.length > budget);
  if (diff.length > budget) { diff = ''; truncated = true; } else budget -= diff.length;
  files.push({ path: name, status, diff, omitted });
 }
 return { root: before.root, files, omitted: Math.max(before.omitted, after.omitted), truncated, capturedAt: after.capturedAt, note: 'Compared with the start of this run. Includes concurrent external edits. Ignored files are excluded; binary, large, symlink and unreadable content may be omitted. This is a review, not an undo checkpoint.' };
}
