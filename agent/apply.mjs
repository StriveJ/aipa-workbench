// Apply a sandboxed task's patch to the main checkout, after the user looks at it.
//
//   node agent/apply.mjs --id wb-... [--yes] [--check]
//
// The patch is downloaded from the cloud (agent token), checked with `git apply --check`, then
// applied. The result is written to the task ledger as `applied`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { join } from 'node:path';

function loadConfig() {
  try {
    return JSON.parse(readFileSync(process.env.WB_AGENT_CONFIG || join(process.cwd(), 'data', 'agent.json'), 'utf8'));
  } catch {
    return {};
  }
}
const config = loadConfig();
const cloud = (process.env.WB_CLOUD_URL || config.cloud || 'http://127.0.0.1:4318').replace(/\/$/, '');
const token = process.env.WB_AGENT_TOKEN || config.token || '';
const cwd = process.env.WB_AGENT_CWD || config.cwd || process.cwd();

const argv = process.argv.slice(2);
const flag = name => argv.includes(name);
const value = name => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : '';
};
const id = value('--id');
if (!id) {
  console.error('usage: node agent/apply.mjs --id <work-item> [--name patch.diff] [--yes] [--check]');
  process.exit(2);
}
if (!token) {
  console.error('agent token missing (data/agent.json or WB_AGENT_TOKEN)');
  process.exit(2);
}

const headers = { 'x-agent-token': token };
const itemResponse = await fetch(cloud + '/agent/item?id=' + encodeURIComponent(id), { headers });
if (!itemResponse.ok) {
  console.error('cannot load task:', itemResponse.status);
  process.exit(1);
}
const item = (await itemResponse.json()).item;
const artifacts = item.artifacts || [];
const name = value('--name') || 'patch.diff';
if (!artifacts.some(artifact => String(artifact.path || '').endsWith(name))) {
  console.error('no ' + name + ' artifact on this task (new-file-only tasks store the file itself)');
  process.exit(1);
}

const download = await fetch(cloud + '/agent/artifact?id=' + encodeURIComponent(id) + '&name=' + encodeURIComponent(name), { headers });
if (!download.ok) {
  console.error('cannot download artifact:', download.status);
  process.exit(1);
}
const patch = (await download.json()).content;

try {
  execFileSync('git', ['-C', cwd, 'apply', '--check', '-'], { input: patch, stdio: ['pipe', 'inherit', 'inherit'] });
} catch {
  console.error('patch does not apply cleanly to ' + cwd);
  process.exit(1);
}
console.log('patch checks out against ' + cwd + ' (' + patch.split('\n').length + ' lines)');
if (flag('--check')) process.exit(0);

if (!flag('--yes')) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('apply this patch to the main checkout? [y/N] ');
  rl.close();
  if (!/^y(es)?$/i.test(answer.trim())) {
    console.log('cancelled');
    process.exit(0);
  }
}

execFileSync('git', ['-C', cwd, 'apply', '-'], { input: patch, stdio: ['pipe', 'inherit', 'inherit'] });
await fetch(cloud + '/agent/applied', {
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify({ id, ok: true, text: name + ' applied to ' + cwd }),
});
console.log('applied; ledger updated');
