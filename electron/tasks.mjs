const MAX_TASKS = 12;
function block(text, language) {
 const pattern = new RegExp('```'+language+'\\s*\\n([\\s\\S]*?)```','g');
 const matches = [...text.matchAll(pattern)];
 const match = matches.length===1 ? matches[0] : null;
 if (!match) throw new Error(`Missing ${language} data. Revise the plan or task response.`);
 let data; try { data=JSON.parse(match[1]); } catch {throw new Error(`Invalid ${language} JSON. Revise the plan or task response.`);}
 return {data,text:text.replace(match[0],'').trim()};
}
export function validateTasks(tasks) {
 if (!Array.isArray(tasks) || !tasks.length || tasks.length>MAX_TASKS) throw new Error('A plan must contain 1–12 ordered tasks.');
 const ids=new Set();
 return tasks.map(t=>{
  if (!t || typeof t.id!=='string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(t.id) || ids.has(t.id)) throw new Error('Plan task IDs must be unique.');
  if (typeof t.title!=='string' || !t.title.trim() || t.title.length>200 || typeof t.description!=='string' || !t.description.trim() || t.description.length>6000) throw new Error('Each task needs a title and bounded description.');
  if (!Array.isArray(t.dependsOn) || t.dependsOn.some(id=>!ids.has(id))) throw new Error('Task dependencies must refer to earlier tasks.');
  if (!Array.isArray(t.checks) || t.checks.length>8 || t.checks.some(c=>typeof c!=='string' || !c.trim() || c.length>1000)) throw new Error('Task checks must be a list of at most eight exact test commands.');
  ids.add(t.id);
  return {id:t.id,title:t.title,description:t.description,dependsOn:[...new Set(t.dependsOn)],checks:[...new Set(t.checks.map(c=>c.trim()))]};
 });
}
export function parsePlan(text) {const parsed=block(text,'tandem_tasks');return {text:parsed.text,tasks:validateTasks(parsed.data.tasks)};}
export function planTasks(plan) {
 return plan.tasks ? validateTasks(plan.tasks) : [{id:'legacy',title:'Implement approved plan',description:plan.text.slice(0,6000),dependsOn:[],checks:[]}];
}
export function taskResult(text) {
 const {data}=block(text,'tandem_result');
 if (!['done','blocked','failed'].includes(data.status) || typeof data.summary!=='string' || data.summary.length>12000) throw new Error('Task result must report done, blocked or failed with a summary.');
 return {status:data.status,summary:data.summary};
}
// Recognize only a single shell wrapper; compound commands are not treated as an exact test match.
export function commandKey(command) {
 const trimmed=command.trim();
 const match=trimmed.match(/^(?:\/bin\/)?(?:ba|z)?sh -lc (['"])([\s\S]*)\1$/);
 return match && !match[2].includes(match[1]) && !/[\\$`]/.test(match[2]) ? match[2].trim() : trimmed;
}
export function checkResults(checks, commands) {
 return checks.map(command=>{
  const matches=commands.filter(c=>commandKey(c.command)===commandKey(command));
  const latest=matches.at(-1);
  return {command,status:!latest?'not_observed':latest.status==='running'?'running':!Number.isInteger(latest.exitCode)?'unknown':latest.exitCode===0?'passed':'failed',exitCode:latest?.exitCode,output:latest?.output || ''};
 });
}
