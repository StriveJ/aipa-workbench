// Home executor agent: claims queued work from the cloud, runs it with the local DSH adapter and
// reports the step stream back. It only makes outbound HTTPS requests; no inbound port is opened.
import { hostname } from 'node:os';
import { createDshAdapter } from '../adapters/dsh/client.mjs';

const cloud = (process.env.WB_CLOUD_URL || 'http://127.0.0.1:4318').replace(/\/$/, '');
const token = process.env.WB_AGENT_TOKEN || '';
const device = process.env.WB_AGENT_ID || hostname();
const cwd = process.env.WB_AGENT_CWD || process.cwd();
const pollMs = Number(process.env.WB_AGENT_POLL_MS || 10_000);

if (!token) {
  console.error('WB_AGENT_TOKEN is required');
  process.exit(2);
}

const adapter = createDshAdapter({ cwd });
let running = true;

const headers = { 'x-agent-token': token, 'x-agent-device': device, 'content-type': 'application/json' };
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
  console.log(JSON.stringify({ at: new Date().toISOString(), event: 'claimed', id: item.id, title: item.title }));
  try {
    const handle = adapter.run({ prompt: promptFor(item), cwd });
    const result = await handle.done;
    await report({ id: item.id, execution_id: executionId, status: 'done', steps: result.steps || [], text: result.text || '' });
    console.log(JSON.stringify({ at: new Date().toISOString(), event: 'reported', id: item.id, steps: (result.steps || []).length }));
  } catch (error) {
    await report({ id: item.id, execution_id: executionId, status: 'failed', steps: [], text: error.message }).catch(() => {});
    console.log(JSON.stringify({ at: new Date().toISOString(), event: 'failed', id: item.id, error: error.message }));
  }
  return true;
}

console.log(JSON.stringify({ at: new Date().toISOString(), event: 'started', cloud, device, cwd }));
while (running) {
  try {
    const didWork = await cycle();
    if (!didWork) await sleep(pollMs);
  } catch (error) {
    console.log(JSON.stringify({ at: new Date().toISOString(), event: 'error', error: error.message }));
    await sleep(pollMs);
  }
}

process.on('SIGINT', () => { running = false; console.log(JSON.stringify({ event: 'stopped' })); process.exit(0); });
process.on('SIGTERM', () => { running = false; process.exit(0); });
