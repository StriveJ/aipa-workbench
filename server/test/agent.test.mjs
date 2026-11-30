import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../index.mjs';

async function withApp(run, options = {}) {
  const previous = process.env.WB_AGENT_TOKEN;
  process.env.WB_AGENT_TOKEN = 'agent-secret';
  const artifactsDir = mkdtempSync(join(tmpdir(), 'wb-agent-artifacts-'));
  const app = createApp({ adapter: { run: async () => ({}) }, artifactsDir, ...options });
  const url = await app.listen();
  try { await run(url, artifactsDir); } finally {
    await app.close();
    if (previous === undefined) delete process.env.WB_AGENT_TOKEN; else process.env.WB_AGENT_TOKEN = previous;
  }
}
const agent = { 'x-agent-token': 'agent-secret', 'content-type': 'application/json' };
async function post(url, path, body, headers = agent) {
  const res = await fetch(url + path, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
async function get(url, path, headers = agent) {
  const res = await fetch(url + path, { headers });
  return { status: res.status, body: res.status === 204 ? {} : await res.json().catch(() => ({})) };
}
const task = () => ({
  title: '妗ユ帴娴嬭瘯', project: 'aipa-workbench', request: '鏈湴鎵ц', gate: 'L1', phase: 'build',
  acceptance: [{ id: 'a1', text: '浜哄伐楠屾敹', verify: 'manual' }],
});

test('agent endpoints require the agent token', async () => {
  await withApp(async url => {
    const denied = await fetch(url + '/agent/next');
    assert.equal(denied.status, 401);
    const report = await post(url, '/agent/report', {}, { 'content-type': 'application/json' });
    assert.equal(report.status, 401);
  });
});

test('agent claims a queued task, runs it, and reports back', async () => {
  await withApp(async (url, artifactsDir) => {
    const created = await post(url, '/work-items', task(), { 'content-type': 'application/json' });
    const claimed = await get(url, '/agent/next');
    assert.equal(claimed.status, 200);
    assert.equal(claimed.body.item.id, created.body.id);
    assert.equal(claimed.body.item.state, 'running');
    assert.equal(claimed.body.item.executor.kind, 'native');

    const empty = await get(url, '/agent/next');
    assert.equal(empty.status, 204);

    const reported = await post(url, '/agent/report', {
      id: created.body.id,
      execution_id: claimed.body.execution_id,
      status: 'done',
      steps: [{ at: new Date().toISOString(), role: 'executor', kind: 'message', summary: 'done' }],
      text: '浠诲姟瀹屾垚',
      artifacts: [{ type: 'diff', name: 'patch.diff', content: '+ bridge\n' }],
    });
    assert.equal(reported.status, 200);
    assert.equal(reported.body.item.state, 'verifying');
    assert.equal(reported.body.item.artifacts.length, 1);
    assert.equal(reported.body.item.artifacts[0].sha256.length, 64);
    assert.ok(existsSync(reported.body.item.artifacts[0].path));

    const detail = await get(url, '/work-items/' + created.body.id, {});
    assert.ok(detail.body.ledger.some(entry => entry.action === 'executed'));
  });
});

test('a failed report blocks the task', async () => {
  await withApp(async url => {
    const created = await post(url, '/work-items', task(), { 'content-type': 'application/json' });
    const claimed = await get(url, '/agent/next');
    const reported = await post(url, '/agent/report', {
      id: created.body.id,
      execution_id: claimed.body.execution_id,
      status: 'failed',
      steps: [],
      text: '鏈湴鎵ц澶辫触',
    });
    assert.equal(reported.status, 200);
    assert.equal(reported.body.item.state, 'blocked');
  });
});

test('routing only claims tasks matching the agent capabilities', async () => {
  await withApp(async url => {
    await post(url, '/work-items', { ...task(), title: '????', capability: 'device' }, { 'content-type': 'application/json' });
    const codeAgent = await get(url, '/agent/next', { 'x-agent-token': 'agent-secret', 'x-agent-capabilities': 'code' });
    assert.equal(codeAgent.status, 204);
    const deviceAgent = await get(url, '/agent/next', { 'x-agent-token': 'agent-secret', 'x-agent-capabilities': 'device,doc' });
    assert.equal(deviceAgent.status, 200);
    assert.equal(deviceAgent.body.item.capability, 'device');
  });
});

test('agent can read its artifact and record an apply', async () => {
  await withApp(async url => {
    const created = await post(url, '/work-items', task(), { 'content-type': 'application/json' });
    const claimed = await get(url, '/agent/next');
    const report = { id: created.body.id, execution_id: claimed.body.execution_id, status: 'done', steps: [], text: 'ok', artifacts: [{ type: 'diff', name: 'patch.diff', content: '+ applied\n' }] };
    await post(url, '/agent/report', report);

    const item = await get(url, '/agent/item?id=' + created.body.id);
    assert.equal(item.status, 200);
    assert.equal(item.body.item.id, created.body.id);

    const artifact = await get(url, '/agent/artifact?id=' + created.body.id + '&name=patch.diff');
    assert.equal(artifact.status, 200);
    assert.equal(artifact.body.content, '+ applied\n');

    const applied = await post(url, '/agent/applied', { id: created.body.id, ok: true, text: 'patch.diff' });
    assert.equal(applied.status, 200);

    const detail = await get(url, '/work-items/' + created.body.id, {});
    assert.ok(detail.body.ledger.some(entry => entry.action === 'applied'));
  });
});

test('heartbeat registers an online agent with capabilities', async () => {
  await withApp(async url => {
    const beat = await post(url, '/agent/heartbeat', { device: 'DESK-A', capabilities: ['code', 'doc'], current_task: null });
    assert.equal(beat.status, 200);
    const agents = await get(url, '/agents', {});
    assert.equal(agents.status, 200);
    const agent = agents.body.agents.find(entry => entry.id === 'DESK-A');
    assert.ok(agent);
    assert.equal(agent.online, true);
    assert.deepEqual(agent.capabilities, ['code', 'doc']);
  });
});

test('passing command checks move the task to awaiting-close, failing ones stay in verifying', async () => {
  await withApp(async url => {
    const checked = { title: '????', project: 'aipa-workbench', request: '???', gate: 'L1', phase: 'build', capability: 'code', acceptance: [{ id: 'a1', text: '??', verify: 'auto', check: { command: 'exit 0' } }] };
    const first = await post(url, '/work-items', checked, { 'content-type': 'application/json' });
    const claimA = await get(url, '/agent/next');
    await post(url, '/agent/report', { id: first.body.id, execution_id: claimA.body.execution_id, status: 'done', steps: [], text: 'ok', checks: [{ id: 'a1', ok: true }] });
    const passed = await get(url, '/work-items/' + first.body.id, {});
    assert.equal(passed.body.item.state, 'awaiting-close');

    const second = await post(url, '/work-items', checked, { 'content-type': 'application/json' });
    const claimB = await get(url, '/agent/next');
    await post(url, '/agent/report', { id: second.body.id, execution_id: claimB.body.execution_id, status: 'done', steps: [], text: 'ok', checks: [{ id: 'a1', ok: false }] });
    const failed = await get(url, '/work-items/' + second.body.id, {});
    assert.equal(failed.body.item.state, 'verifying');
    assert.equal(failed.body.item.checks[0].ok, false);
  });
});


test('apply requests are queued for the agent and cleared after applying', async () => {
  await withApp(async url => {
    const created = await post(url, '/work-items', task(), { 'content-type': 'application/json' });
    const claimed = await get(url, '/agent/next');
    await post(url, '/agent/report', { id: created.body.id, execution_id: claimed.body.execution_id, status: 'done', steps: [], text: 'ok', artifacts: [{ type: 'diff', name: 'patch.diff', content: '+ one\n' }] });

    const requested = await post(url, '/work-items/' + created.body.id + '/apply', {}, { 'content-type': 'application/json' });
    assert.equal(requested.status, 202);
    assert.equal(requested.body.item.apply_requested, true);

    const commands = await get(url, '/agent/commands');
    assert.equal(commands.status, 200);
    assert.ok(commands.body.commands.some(command => command.id === created.body.id));

    await post(url, '/agent/applied', { id: created.body.id, ok: true, text: 'patch.diff' });
    const detail = await get(url, '/work-items/' + created.body.id, {});
    assert.equal(detail.body.item.apply_requested, false);
    assert.ok(detail.body.ledger.some(entry => entry.action === 'apply-requested'));
    assert.ok(detail.body.ledger.some(entry => entry.action === 'applied'));
  });
});

test('a running task can be requeued and claimed again', async () => {
  await withApp(async url => {
    const created = await post(url, '/work-items', task(), { 'content-type': 'application/json' });
    const first = await get(url, '/agent/next');
    assert.equal(first.status, 200);
    const requeued = await post(url, '/work-items/' + created.body.id + '/requeue', {});
    assert.equal(requeued.status, 200);
    assert.equal(requeued.body.item.state, 'queued');
    assert.equal(requeued.body.item.executor, null);
    const second = await get(url, '/agent/next');
    assert.equal(second.status, 200);
    assert.equal(second.body.item.id, created.body.id);
  });
});

test('a finished task pushes a task event to the notifier', async () => {
  const events = [];
  const notifier = { task: async item => { events.push(item); return { ok: true }; } };
  await withApp(async url => {
    const created = await post(url, '/work-items', task(), { 'content-type': 'application/json' });
    const claimed = await get(url, '/agent/next');
    await post(url, '/agent/report', { id: created.body.id, execution_id: claimed.body.execution_id, status: 'done', steps: [], text: 'done' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(events.length, 1);
    assert.equal(events[0].id, created.body.id);
  }, { notifier });
});
