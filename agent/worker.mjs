// Home executor agent: claims queued work from the cloud, runs it with the local DSH adapter and
// reports the step stream plus the workspace diff back. Outbound HTTPS only; no inbound port.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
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

function git(args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 });
  } catch {
    return '';
  }
}

function gitWithEnv(args, env) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000, env });
}

// Snapshot the tracked state without touching the real index or working tree, so the diff can be
// scoped to this task instead of the whole repository.
function createSnapshot() {
  const index = join(tmpdir(), 'wb-snap-' + randomUUID() + '.index');
  const env = {
    ...process.env,
    GIT_INDEX_FILE: index,
    GIT_AUTHOR_NAME: 'AIPA Agent', GIT_AUTHOR_EMAIL: 'agent@local',
    GIT_COMMITTER_NAME: 'AIPA Agent', GIT_COMMITTER_EMAIL: 'agent@local',
  };
  try {
    gitWithEnv(['read-tree', 'HEAD'], env);
    gitWithEnv(['add', '-u'], env);
    const tree = gitWithEnv(['write-tree'], env).trim();
    const commit = gitWithEnv(['commit-tree', tree, '-p', 'HEAD', '-m', 'task snapshot'], env).trim();
    const status = git(['status', '--porcelain']);
    const untracked = new Set(status.split('\n').filter(line => line.startsWith('?? ')).map(line => line.slice(3).trim()));
    return { commit, untracked };
  } finally {
    try { unlinkSync(index); } catch { /* index may not exist */ }
  }
}

function collectArtifacts(snapshot) {
  if (!snapshot) return [];
  const diff = git(['diff', '--no-color', snapshot.commit]);
  const nameStatus = git(['diff', '--name-status', snapshot.commit]);
  const status = git(['status', '--porcelain']);
  const nowUntracked = new Set(status.split('\n').filter(line => line.startsWith('?? ')).map(line => line.slice(3).trim()));
  const newFiles = [...nowUntracked].filter(file => !snapshot.untracked.has(file));
  const artifacts = [];
  if (diff.trim()) artifacts.push({ type: 'diff', name: 'patch.diff', content: diff });
  const statusLines = [nameStatus.trim(), ...newFiles.map(file => '?? ' + file)].filter(Boolean).join('\n');
  if (statusLines.trim()) artifacts.push({ type: 'file', name: 'status.txt', content: statusLines + '\n' });
  for (const file of newFiles.slice(0, 3)) {
    try {
      const path = join(cwd, file);
      if (statSync(path).size > 100_000) continue;
      artifacts.push({ type: 'file', name: basename(file), content: readFileSync(path, 'utf8') });
    } catch { /* unreadable files are skipped */ }
  }
  return artifacts;
}

const adapter = createDshAdapter({ cwd });
let running = true;

const headers = { 'x-agent-token': token, 'x-agent-device': device, 'x-agent-capabilities': capabilities.join(','), 'content-type': 'application/json' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function promptFor(item) {
  const acceptance = (item.acceptance || []).map(entry => '- ' + entry.text + ' (' + entry.verify + ')').join('\n');
  return ['你在执行工作台派发的一个任务。只做任务要求的事，完成后用一句话总结。', '任务：' + item.title, '原始请求：' + item.request, '验收标准：', acceptance].join('\n');
}

async function report(body) {
  const response = await fetch(cloud + '/agent/report', { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('report failed: ' + (data.error || response.status));
  return data;
}

async function cycle() {
  const response = await fetch(cloud + '/agent/next', { headers });
  if (response.status === 204) return false;
  if (!response.ok) throw new Error('claim failed: ' + response.status);
  const { item, execution_id: executionId } = await response.json();
  log('claimed', { id: item.id, title: item.title });
  try {
    const snapshot = createSnapshot();
    const handle = adapter.run({ prompt: promptFor(item), cwd });
    const result = await handle.done;
    const artifacts = collectArtifacts(snapshot);
    await report({ id: item.id, execution_id: executionId, status: 'done', steps: result.steps || [], text: result.text || '', artifacts });
    log('reported', { id: item.id, steps: (result.steps || []).length, artifacts: artifacts.length });
  } catch (error) {
    await report({ id: item.id, execution_id: executionId, status: 'failed', steps: [], text: error.message }).catch(() => {});
    log('failed', { id: item.id, error: error.message });
  }
  return true;
}

log('started', { cloud, device, cwd });
while (running) {
  try {
    const didWork = await cycle();
    if (!didWork) await sleep(pollMs);
  } catch (error) {
    log('error', { error: error.message });
    await sleep(pollMs);
  }
}

process.on('SIGINT', () => { running = false; log('stopped'); process.exit(0); });
process.on('SIGTERM', () => { running = false; process.exit(0); });
