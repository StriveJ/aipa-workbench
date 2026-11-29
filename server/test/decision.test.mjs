import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../index.mjs';

async function withApp(run) {
  const app = createApp({ adapter: { run: async () => ({ sessionId: 's', text: '', steps: [] }) } });
  const url = await app.listen();
  try { await run(url, app); } finally { await app.close(); }
}
async function post(url, path, body) {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
async function get(url, path) { return (await fetch(url + path)).json(); }

const task = (overrides = {}) => ({
  title: '决策卡测试', project: 'aipa-workbench', request: '验证决策卡',
  gate: 'L2', phase: 'build',
  acceptance: [{ id: 'a1', text: '人工验收', verify: 'manual' }],
  ...overrides,
});

const decision = (overrides = {}) => ({
  recommendation: '先加参数，不动默认行为',
  confidence: 0.82,
  reversibility: 'reversible',
  cost_of_wrong: '半天',
  counterargument: '如果只有你一个人用，参数可能永远不被使用',
  ruled_out: [
    { option: '全量重导', reason: '慢' },
    { option: '只写文档', reason: '不解决问题' },
  ],
  what_would_change: '一周内没有第二次需求就撤回',
  irreversible: false,
  ...overrides,
});

async function runningItem(url) {
  const created = await post(url, '/work-items', task());
  const id = created.body.id;
  await post(url, '/work-items/' + id + '/dispatch', { role: 'workbench' });
  await post(url, '/work-items/' + id + '/ack', { role: 'executor' });
  return id;
}

test('space is stored and filters the list', async () => {
  await withApp(async url => {
    await post(url, '/work-items', task({ title: 'work item' }));
    await post(url, '/work-items', task({ title: 'life item', space: 'life' }));
    const work = await get(url, '/work-items?space=work');
    const life = await get(url, '/work-items?space=life');
    assert.equal(work.items.length, 1);
    assert.equal(life.items.length, 1);
    assert.equal(life.items[0].space, 'life');
  });
});

test('request-approval rejects a missing decision card', async () => {
  await withApp(async url => {
    const id = await runningItem(url);
    const res = await post(url, '/work-items/' + id + '/request-approval', { role: 'workbench' });
    assert.equal(res.status, 400);
  });
});

test('request-approval rejects a card without a counterargument', async () => {
  await withApp(async url => {
    const id = await runningItem(url);
    const res = await post(url, '/work-items/' + id + '/request-approval', { role: 'workbench', decision: decision({ counterargument: '' }) });
    assert.equal(res.status, 400);
    assert.ok(res.body.problems.some(problem => problem.includes('counterargument')));
  });
});

test('request-approval rejects fewer than two ruled-out options', async () => {
  await withApp(async url => {
    const id = await runningItem(url);
    const res = await post(url, '/work-items/' + id + '/request-approval', { role: 'workbench', decision: decision({ ruled_out: [{ option: 'A', reason: 'x' }] }) });
    assert.equal(res.status, 400);
    assert.ok(res.body.problems.some(problem => problem.includes('ruled_out')));
  });
});

test('a complete decision card moves the task to awaiting-approval and ledgers the challenge', async () => {
  await withApp(async url => {
    const id = await runningItem(url);
    const res = await post(url, '/work-items/' + id + '/request-approval', { role: 'workbench', decision: decision() });
    assert.equal(res.status, 200);
    assert.equal(res.body.item.state, 'awaiting-approval');
    assert.equal(res.body.item.decision.counterargument.length > 0, true);
    const detail = await get(url, '/work-items/' + id);
    assert.ok(detail.ledger.some(entry => entry.action === 'challenged'));
  });
});

test('debt accrues and is repaid per work item', async () => {
  await withApp(async url => {
    const id = await runningItem(url);
    await post(url, '/debt', { work_item_id: id, action: 'accrue', summary: 'auto executed' });
    await post(url, '/debt', { work_item_id: id, action: 'accrue', summary: 'auto executed again' });
    let status = await get(url, '/debt?space=work');
    assert.equal(status.outstanding, 2);
    assert.equal(status.cleared, false);
    await post(url, '/debt', { work_item_id: id, action: 'repay', summary: 'weekly review' });
    status = await get(url, '/debt?space=work');
    assert.equal(status.outstanding, 1);
    await post(url, '/debt', { work_item_id: id, action: 'repay', summary: 'weekly review' });
    status = await get(url, '/debt?space=work');
    assert.equal(status.outstanding, 0);
    assert.equal(status.cleared, true);
  });
});
