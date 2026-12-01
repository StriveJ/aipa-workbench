// Home executor agent: claims queued work from the cloud, runs it with the local DSH adapter and
// reports the step stream plus the workspace diff back. Outbound HTTPS only; no inbound port.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, unlinkSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createDshAdapter } from '../adapters/dsh/client.mjs';

function loadConfig() {
  const file = process.env.WB_AGENT_CONFIG || join(process.cwd(), 'data', 'agent.json');
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}
const config = loadConfig();
const cloud = (process.env.WB_CLOUD_URL || config.cloud || 'http://127.0.0.1:4318').replace(/\/$/, '');
const token = process.env.WB_AGENT_TOKEN || config.token || '';
const device = process.env.WB_AGENT_ID || config.device || hostname();
const cwd = process.env.WB_AGENT_CWD || config.cwd || process.cwd();
const pollMs = Number(process.env.WB_AGENT_POLL_MS || config.pollMs || 10_000);
const capabilities = (Array.isArray(config.capabilities) ? config.capabilities : String(process.env.WB_AGENT_CAPABILITIES || config.capabilities || 'code').split(','))
  .map(value => value.trim())
  .filter(Boolean);
const logFile = join(process.cwd(), 'data', 'agent.log');

if (!token) {
  console.error('WB_AGENT_TOKEN or data/agent.json token is required');
  process.exit(2);
}

function log(event, extra = {}) {
  const line = JSON.stringify({ at: new Date().toISOString(), event, ...extra });
  console.log(line);
  try {
    mkdirSync(dirname(logFile), { recursive: true });
    appendFileSync(logFile, line + '\n', 'utf8');
  } catch { /* logging must never stop execution */ }
}

// Snapshot the tracked state without touching the real index or working tree, so the diff can be
// scoped to this task instead of the whole repository.
function createSnapshot(dir = cwd) {
  const index = join(tmpdir(), 'wb-snap-' + randomUUID() + '.index');
  const env = {
    ...process.env,
    GIT_INDEX_FILE: index,
    GIT_AUTHOR_NAME: 'AIPA Agent', GIT_AUTHOR_EMAIL: 'agent@local',
    GIT_COMMITTER_NAME: 'AIPA Agent', GIT_COMMITTER_EMAIL: 'agent@local',
  };
  try {
    execFileSync('git', ['-C', dir, 'read-tree', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env });
    execFileSync('git', ['-C', dir, 'add', '-u'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env });
    const tree = execFileSync('git', ['-C', dir, 'write-tree'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env }).trim();
    const commit = execFileSync('git', ['-C', dir, 'commit-tree', tree, '-p', 'HEAD', '-m', 'task snapshot'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env }).trim();
    const status = execFileSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const untracked = new Set(status.split('\n').filter(line => line.startsWith('?? ')).map(line => line.slice(3).trim()));
    return { commit, untracked };
  } finally {
    try { unlinkSync(index); } catch { /* index may not exist */ }
  }
}

function collectArtifacts(snapshot, dir = cwd) {
  if (!snapshot) return [];
  const run = args => {
    try {
      return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 });
    } catch {
      return '';
    }
  };
  const diff = run(['diff', '--no-color', snapshot.commit]);
  const nameStatus = run(['diff', '--name-status', snapshot.commit]);
  const status = run(['status', '--porcelain']);
  const nowUntracked = new Set(status.split('\n').filter(line => line.startsWith('?? ')).map(line => line.slice(3).trim()));
  const newFiles = [...nowUntracked].filter(file => !snapshot.untracked.has(file));
  const artifacts = [];
  if (diff.trim()) artifacts.push({ type: 'diff', name: 'patch.diff', content: diff });
  const statusLines = [nameStatus.trim(), ...newFiles.map(file => '?? ' + file)].filter(Boolean).join('\n');
  if (statusLines.trim()) artifacts.push({ type: 'file', name: 'status.txt', content: statusLines + '\n' });
  for (const file of newFiles.slice(0, 3)) {
    try {
      const path = join(dir, file);
      if (statSync(path).size > 100_000) continue;
      artifacts.push({ type: 'file', name: basename(file), content: readFileSync(path, 'utf8') });
    } catch { /* unreadable files are skipped */ }
  }
  return artifacts;
}

// Sandbox: run each task in a detached git worktree so the main checkout is never touched. The
// worktree is removed afterwards; a task that should land in main needs an explicit merge later.
function prepareWorkspace() {
  const enabled = process.env.WB_AGENT_SANDBOX === '1' || config.sandbox === true;
  if (!enabled) return { cwd, sandbox: false, cleanup() {} };
  const dir = mkdtempSync(join(tmpdir(), 'wb-sandbox-'));
  execFileSync('git', ['-C', cwd, 'worktree', 'add', '--detach', dir, 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 });
  const modules = join(cwd, 'node_modules');
  if (existsSync(modules)) {
    try { symlinkSync(modules, join(dir, 'node_modules'), 'junction'); } catch { /* fall back without deps */ }
  }
  return {
    cwd: dir,
    sandbox: true,
    cleanup() {
      // Remove the junction first: letting `git worktree remove` recurse into it can delete the
      // main checkout's node_modules on Windows.
      try { execFileSync('cmd.exe', ['/c', 'rmdir', join(dir, 'node_modules')], { stdio: 'ignore' }); } catch { /* no junction */ }
      try { execFileSync('git', ['-C', cwd, 'worktree', 'remove', '--force', dir], { stdio: 'ignore', timeout: 30_000 }); } catch { /* best effort */ }
    },
  };
}

const adapter = createDshAdapter({ cwd });
let running = true;

const headers = { 'x-agent-token': token, 'x-agent-device': device, 'x-agent-capabilities': capabilities.join(','), 'content-type': 'application/json' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let lastBeat = 0;

async function beat(currentTask = null, force = false) {
  if (!force && Date.now() - lastBeat < 30_000) return;
  lastBeat = Date.now();
  try {
    await fetch(cloud + '/agent/heartbeat', {
      method: 'POST',
      headers,
      body: JSON.stringify({ device, label: config.label || device, hostname: hostname(), capabilities, current_task: currentTask, sandbox: process.env.WB_AGENT_SANDBOX === '1' || config.sandbox === true }),
    });
  } catch { /* the next loop retries */ }
}

function promptFor(item) {
  const acceptance = (item.acceptance || []).map(entry => '- ' + entry.text + ' (' + entry.verify + ')').join('\n');
  return ['你在执行工作台派发的一个任务。只做任务要求的事，完成后用一句话总结。', '任务：' + item.title, '原始请求：' + item.request, '验收标准：', acceptance].join('\n');
}

function runChecks(item, dir) {
  const checks = [];
  for (const entry of item.acceptance || []) {
    const command = entry.check?.command;
    if (!command) continue;
    const started = Date.now();
    const result = spawnSync('cmd.exe', ['/c', command], { cwd: dir, encoding: 'utf8', timeout: 120_000 });
    checks.push({
      id: entry.id || 'check',
      command,
      ok: result.status === 0,
      exit_code: result.status,
      output: String((result.stdout || '') + (result.stderr || '')).slice(-2000),
      ms: Date.now() - started,
    });
  }
  return checks;
}

async function report(body) {
  const response = await fetch(cloud + '/agent/report', { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('report failed: ' + (data.error || response.status));
  return data;
}

async function processCommands() {
  const response = await fetch(cloud + '/agent/commands', { headers });
  if (!response.ok) return;
  const commands = (await response.json()).commands || [];
  for (const command of commands) {
    const download = await fetch(cloud + '/agent/artifact?id=' + encodeURIComponent(command.id) + '&name=patch.diff', { headers });
    let ok = false;
    let text = 'download failed: ' + download.status;
    if (download.ok) {
      const patch = (await download.json()).content;
      const check = spawnSync('git', ['-C', cwd, 'apply', '--check', '-'], { input: patch, encoding: 'utf8' });
      if (check.status === 0) {
        const apply = spawnSync('git', ['-C', cwd, 'apply', '-'], { input: patch, encoding: 'utf8' });
        ok = apply.status === 0;
        text = ok ? 'patch applied to ' + cwd : 'apply failed: ' + String(apply.stderr || '').slice(0, 200);
      } else {
        text = 'check failed: ' + String(check.stderr || '').slice(0, 200);
      }
    }
    await fetch(cloud + '/agent/applied', {
      method: 'POST', headers, body: JSON.stringify({ id: command.id, ok, text }),
    }).catch(() => {});
    log('apply-command', { id: command.id, ok, text: text.slice(0, 120) });
  }
}

async function cycle() {
  const response = await fetch(cloud + '/agent/next', { headers });
  if (response.status === 204) return false;
  if (!response.ok) throw new Error('claim failed: ' + response.status);
  const { item, execution_id: executionId } = await response.json();
  log('claimed', { id: item.id, title: item.title });
  await beat(item.id, true);
  const workspace = prepareWorkspace();
  try {
    const snapshot = createSnapshot(workspace.cwd);
    const streamed = [];
    let lastProgress = 0;
    const onStep = step => {
      streamed.push(step);
      const now = Date.now();
      if (now - lastProgress < 5000) return;
      lastProgress = now;
      void fetch(cloud + '/agent/progress', {
        method: 'POST', headers,
        body: JSON.stringify({ id: item.id, execution_id: executionId, steps: streamed.slice(-200) }),
      }).catch(() => {});
    };
    const handle = adapter.run({ prompt: promptFor(item), cwd: workspace.cwd, onStep });
    const result = await handle.done;
    const artifacts = collectArtifacts(snapshot, workspace.cwd);
    const checks = runChecks(item, workspace.cwd);
    await report({ id: item.id, execution_id: executionId, status: 'done', steps: result.steps || [], text: result.text || '', artifacts, checks });
    log('reported', { id: item.id, steps: (result.steps || []).length, artifacts: artifacts.length, checks: checks.length, sandbox: workspace.sandbox });
  } catch (error) {
    await report({ id: item.id, execution_id: executionId, status: 'failed', steps: [], text: error.message }).catch(() => {});
    log('failed', { id: item.id, error: error.message, sandbox: workspace.sandbox });
  } finally {
    workspace.cleanup();
    await beat(null, true);
  }
  return true;
}

log('started', { cloud, device, cwd });
await beat(null, true);
while (running) {
  try {
    await processCommands();
    const didWork = await cycle();
    if (!didWork) {
      await beat(null);
      await sleep(pollMs);
    }
  } catch (error) {
    log('error', { error: error.message });
    await sleep(pollMs);
  }
}

process.on('SIGINT', () => { running = false; log('stopped'); process.exit(0); });
process.on('SIGTERM', () => { running = false; process.exit(0); });
