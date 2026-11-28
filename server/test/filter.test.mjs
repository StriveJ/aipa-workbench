import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../index.mjs';

async function withApp(run) {
  const app = createApp();
  const url = await app.listen();
  try { await run(url, app); } finally { await app.close(); }
}

async function post(url, path, body) {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

async function get(url, path) {
  const res = await fetch(url + path);
  return { status: res.status, body: await res.json() };
}

const task = (overrides = {}) => ({
  title: '按项目筛选任务',
  project: 'AIPA',
  request: '验证项目筛选',
  gate: 'L1',
  acceptance: [{ id: 'a1', text: '项目筛选生效', verify: 'auto' }],
  ...overrides,
});

test('project filter returns only the matching work items', async () => {
  await withApp(async url => {
    const aipa = await post(url, '/work-items', task({ title: 'AIPA 任务', project: 'AIPA' }));
    const urd = await post(url, '/work-items', task({ title: 'URD450 任务', project: 'URD450' }));
    assert.equal(aipa.status, 201);
    assert.equal(urd.status, 201);

    const res = await get(url, '/work-items?project=AIPA');
    assert.equal(res.status, 200);
    assert.equal(res.body.count, 1);
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.items[0].project, 'AIPA');
    assert.equal(res.body.items[0].id, aipa.body.id);
  });
});

test('project filter returns an empty list when nothing matches', async () => {
  await withApp(async url => {
    const created = await post(url, '/work-items', task({ project: 'AIPA' }));
    assert.equal(created.status, 201);

    const res = await get(url, '/work-items?project=NO-SUCH-PROJECT');
    assert.equal(res.status, 200);
    assert.equal(res.body.count, 0);
    assert.deepEqual(res.body.items, []);
  });
});

test('omitting the project parameter returns every work item', async () => {
  await withApp(async url => {
    await post(url, '/work-items', task({ title: 'AIPA 任务', project: 'AIPA' }));
    await post(url, '/work-items', task({ title: 'URD450 任务', project: 'URD450' }));

    const res = await get(url, '/work-items');
    assert.equal(res.status, 200);
    assert.equal(res.body.count, 2);
    assert.deepEqual(res.body.items.map(item => item.project).sort(), ['AIPA', 'URD450']);

    const empty = await get(url, '/work-items?project=');
    assert.equal(empty.status, 200);
    assert.equal(empty.body.count, 2);
  });
});
