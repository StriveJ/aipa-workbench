import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../index.mjs';
import { createNotifier, formatDecisionCard, formatTaskEvent } from '../notify.mjs';

const decision = {
  recommendation: '先加参数，不动默认行为',
  confidence: 0.82,
  reversibility: 'reversible',
  cost_of_wrong: '半天',
  counterargument: '它可能永远不被使用',
  ruled_out: [{ option: '全量重导', reason: '慢' }, { option: '只写文档', reason: '不解决问题' }],
  what_would_change: '一周内没有第二次需求',
  irreversible: false,
};

const item = {
  id: 'wb-20261129-abcd',
  title: '给导入器加按轮过滤',
  decision,
};

test('decision card markdown carries the counterargument and a link', () => {
  const text = formatDecisionCard(item, { baseUrl: 'https://wb.example' });
  assert.match(text, /待你拍板/);
  assert.match(text, /它可能永远不被使用/);
  assert.match(text, /82%/);
  assert.match(text, /发送于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
  assert.match(text, /https:\/\/wb\.example\/decide\?id=wb-20261129-abcd/);
  assert.match(text, /入口：https:\/\/wb\.example/);
  assert.match(text, /全量重导/);
});

test('a loopback entry URL is not pushed to the phone', async () => {
  let called = false;
  const notifier = createNotifier({ root: 'C:/nonexistent', webhook: 'https://example.invalid/hook', fetchImpl: async () => { called = true; return { ok: true, json: async () => ({ errcode: 0 }) }; } });
  const result = await notifier.decision(item, { baseUrl: 'http://127.0.0.1:4318' });
  assert.equal(result.skipped, true);
  assert.equal(called, false);
});

test('task events carry the state and a task link', () => {
  const text = formatTaskEvent({ ...item, id: 'wb-1', state: 'awaiting-close', project: 'aipa-workbench', gate: 'L1', executions: [{ steps: [{ summary: '改了 README' }] }] }, { baseUrl: 'https://wb.example' });
  assert.match(text, /待收尾/);
  assert.match(text, /改了 README/);
  assert.match(text, /https:\/\/wb\.example\/task\?id=wb-1/);
});

async function withApp(run, options) {
  const app = createApp(options);
  const url = await app.listen();
  try { await run(url, app); } finally { await app.close(); }
}
async function post(url, path, body) {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

async function runningItem(url) {
  const created = await post(url, '/work-items', {
    title: '决策推送测试', project: 'aipa-workbench', request: 'x', gate: 'L2', phase: 'build',
    acceptance: [{ id: 'a1', text: '人工验收', verify: 'manual' }],
  });
  const id = created.body.id;
  await post(url, '/work-items/' + id + '/dispatch', { role: 'workbench' });
  await post(url, '/work-items/' + id + '/ack', { role: 'executor' });
  return id;
}

test('request-approval pushes the decision card', async () => {
  const sent = [];
  const notifier = { enabled: true, decision: async (card, options) => { sent.push({ id: card.id, options }); return { ok: true }; } };
  await withApp(async url => {
    const id = await runningItem(url);
    const res = await post(url, '/work-items/' + id + '/request-approval', { role: 'workbench', decision });
    assert.equal(res.status, 200);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].id, id);
  }, { adapter: { run: async () => ({}) }, notifier });
});

test('a failing notifier does not break the approval request', async () => {
  const notifier = { enabled: true, decision: async () => { throw new Error('webhook down'); } };
  await withApp(async url => {
    const id = await runningItem(url);
    const res = await post(url, '/work-items/' + id + '/request-approval', { role: 'workbench', decision });
    assert.equal(res.status, 200);
  }, { adapter: { run: async () => ({}) }, notifier });
});

test('notify test endpoint reports the channel result', async () => {
  const notifier = { enabled: true, test: async () => ({ ok: true, errcode: 0 }) };
  await withApp(async url => {
    const res = await post(url, '/notify/test', {});
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
  }, { adapter: { run: async () => ({}) }, notifier });
});
