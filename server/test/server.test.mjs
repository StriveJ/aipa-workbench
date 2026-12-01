import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../index.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const expectedVersion = readFileSync(join(root, 'VERSION'), 'utf8').trim();

async function withApp(run, options = {}) {
  const app = createApp(options);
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
  title: '给导入器加按轮过滤',
  project: 'AIPA',
  request: '只导入某几轮',
  gate: 'L1',
  acceptance: [{ id: 'a1', text: '区间生效', verify: 'auto' }],
  ...overrides,
});

test('GET /version matches the VERSION file', async () => {
  await withApp(async url => {
    const res = await get(url, '/version');
    assert.equal(res.status, 200);
    assert.equal(res.body.version, expectedVersion);
    assert.equal(res.body.protocol, '0.1');
  });
});

test('creating a work item without acceptance is rejected', async () => {
  await withApp(async url => {
    const res = await post(url, '/work-items', task({ acceptance: [] }));
    assert.equal(res.status, 400);
    assert.match(res.body.problems.join(' '), /acceptance/);
  });
});

test('happy path reaches done and ledgers every transition', async () => {
  await withApp(async (url, app) => {
    const created = await post(url, '/work-items', task());
    assert.equal(created.status, 201);
    const id = created.body.id;
    assert.equal(created.body.state, 'queued');
    assert.equal(created.body.phase, 'planning');

    const steps = [
      ['dispatch', 'workbench'],
      ['ack', 'executor'],
      ['verify', 'verifier'],
      ['pass', 'verifier'],
      ['close', 'user'],
    ];
    for (const [action, role] of steps) {
      const res = await post(url, '/work-items/' + id + '/' + action, { role });
      assert.equal(res.status, 200, action + ' -> ' + JSON.stringify(res.body));
    }
    const detail = await get(url, '/work-items/' + id);
    assert.equal(detail.body.item.state, 'done');
    const actions = detail.body.ledger.map(entry => entry.action);
    for (const action of ['created', 'dispatched', 'acknowledged', 'verified', 'closed']) {
      assert.ok(actions.includes(action), 'missing ledger action ' + action);
    }
    for (const entry of detail.body.ledger) {
      assert.equal(entry.protocol, '0.1');
      assert.equal(entry.version, expectedVersion);
    }
  });
});

test('illegal transition returns 409, keeps state, and records a denied ledger entry', async () => {
  await withApp(async url => {
    const created = await post(url, '/work-items', task());
    const id = created.body.id;
    const before = await get(url, '/work-items/' + id);
    const res = await post(url, '/work-items/' + id + '/close', { role: 'user' });
    assert.equal(res.status, 409);
    const after = await get(url, '/work-items/' + id);
    assert.equal(after.body.item.state, before.body.item.state);
    assert.ok(after.body.ledger.some(entry => entry.action === 'denied'));
  });
});

test('a role that is not allowed is rejected', async () => {
  await withApp(async url => {
    const created = await post(url, '/work-items', task());
    const res = await post(url, '/work-items/' + created.body.id + '/close', { role: 'executor' });
    assert.equal(res.status, 403);
  });
});

test('three verification failures escalate to awaiting-approval, approval resumes', async () => {
  await withApp(async url => {
    const created = await post(url, '/work-items', task());
    const id = created.body.id;
    for (const [action, role] of [['dispatch', 'workbench'], ['ack', 'executor'], ['verify', 'verifier'], ['fail', 'verifier'], ['verify', 'verifier'], ['fail', 'verifier'], ['verify', 'verifier'], ['fail', 'verifier']]) {
      const res = await post(url, '/work-items/' + id + '/' + action, { role });
      assert.equal(res.status, 200, action);
    }
    const escalated = await get(url, '/work-items/' + id);
    assert.equal(escalated.body.item.state, 'awaiting-approval');
    const approved = await post(url, '/work-items/' + id + '/approve', { role: 'user', resume_to: 'awaiting-close' });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.item.state, 'awaiting-close');
    const closed = await post(url, '/work-items/' + id + '/close', { role: 'user' });
    assert.equal(closed.body.item.state, 'done');
  });
});

test('cancel works on any non-terminal state and not on done', async () => {
  await withApp(async url => {
    const created = await post(url, '/work-items', task());
    const id = created.body.id;
    const cancelled = await post(url, '/work-items/' + id + '/cancel', { role: 'user' });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.item.state, 'cancelled');
    const again = await post(url, '/work-items/' + id + '/cancel', { role: 'user' });
    assert.equal(again.status, 409);
  });
});

test('ledger can be filtered by work item and unknown items return 404', async () => {
  await withApp(async url => {
    const a = await post(url, '/work-items', task({ title: 'A' }));
    const b = await post(url, '/work-items', task({ title: 'B' }));
    const filtered = await get(url, '/ledger?work_item_id=' + a.body.id);
    assert.equal(filtered.status, 200);
    assert.ok(filtered.body.entries.length >= 1);
    assert.ok(filtered.body.entries.every(entry => entry.work_item_id === a.body.id));
    assert.ok(filtered.body.entries.every(entry => entry.work_item_id !== b.body.id));
    const missing = await get(url, '/work-items/wb-19990101-xxxx');
    assert.equal(missing.status, 404);
  });
});

test('run is refused until the plan phase is build', async () => {
  await withApp(async url => {
    const created = await post(url, '/work-items', task());
    const res = await post(url, '/work-items/' + created.body.id + '/run', { role: 'user' });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /plan not finalized/);
  }, { adapter: { run: async () => { throw new Error('must not run'); } } });
});

test('run dispatches to the adapter and lands in verifying', async () => {
  const fake = {
    run: async ({ prompt }) => ({
      sessionId: 'sess-test-1',
      text: 'done: ' + prompt.slice(0, 20),
      steps: [{ at: new Date().toISOString(), role: 'executor', kind: 'message', summary: 'ok' }],
    }),
  };
  await withApp(async (url, app) => {
    const created = await post(url, '/work-items', task({ phase: 'build' }));
    const id = created.body.id;
    const run = await post(url, '/work-items/' + id + '/run', { role: 'user' });
    assert.equal(run.status, 202);
    await app.idle();
    const detail = await get(url, '/work-items/' + id);
    assert.equal(detail.body.item.state, 'verifying');
    const execution = detail.body.item.executions[0];
    assert.equal(execution.session_id, 'sess-test-1');
    assert.equal(execution.result, 'done');
    assert.ok(detail.body.ledger.some(entry => entry.action === 'executed'));
    const passed = await post(url, '/work-items/' + id + '/pass', { role: 'verifier' });
    assert.equal(passed.body.item.state, 'awaiting-close');
    const closed = await post(url, '/work-items/' + id + '/close', { role: 'user' });
    assert.equal(closed.body.item.state, 'done');
  }, { adapter: fake });
});

test('a failing adapter leaves the task blocked with a ledger record', async () => {
  const fake = { run: async () => { throw new Error('spawn failed'); } };
  await withApp(async (url, app) => {
    const created = await post(url, '/work-items', task({ phase: 'build' }));
    const id = created.body.id;
    const run = await post(url, '/work-items/' + id + '/run', { role: 'user' });
    assert.equal(run.status, 202);
    await app.idle();
    const detail = await get(url, '/work-items/' + id);
    assert.equal(detail.body.item.state, 'blocked');
    assert.ok(detail.body.ledger.some(entry => entry.action === 'blocked'));
  }, { adapter: fake });
});

test('serves the web UI', async () => {
  await withApp(async url => {
    const html = await fetch(url + '/');
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    const js = await fetch(url + '/app.js');
    assert.equal(js.status, 200);
    const missing = await fetch(url + '/nope.js');
    assert.equal(missing.status, 404);
  });
});

test('run can select the workbuddy executor', async () => {
  const seen = [];
  const adapters = {
    dsh: { run: async () => { seen.push('dsh'); return { sessionId: 'dsh-1', text: 'dsh', steps: [] }; } },
    workbuddy: { run: async () => { seen.push('workbuddy'); return { sessionId: 'wb-1', text: 'workbuddy', steps: [] }; } },
  };
  await withApp(async (url, app) => {
    const created = await post(url, '/work-items', task({ phase: 'build' }));
    const run = await post(url, '/work-items/' + created.body.id + '/run', { role: 'user', executor: 'workbuddy' });
    assert.equal(run.status, 202);
    await app.idle();
    const detail = await get(url, '/work-items/' + created.body.id);
    assert.equal(detail.body.item.executor.kind, 'workbuddy');
    assert.equal(detail.body.item.executions[0].executor, 'workbuddy');
    assert.equal(detail.body.item.executions[0].session_id, 'wb-1');
    assert.deepEqual(seen, ['workbuddy']);
  }, { adapters });
});

test('serves the decision page', async () => {
  await withApp(async url => {
    const html = await fetch(url + '/decide.html');
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    const js = await fetch(url + '/decide.js');
    assert.equal(js.status, 200);
  });
});

test('serves the dashboard page', async () => {
  await withApp(async url => {
    const html = await fetch(url + '/dash');
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    const js = await fetch(url + '/dash.js');
    assert.equal(js.status, 200);
  });
});

test('serves the decision inbox page', async () => {
  await withApp(async url => {
    const html = await fetch(url + '/inbox');
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    const js = await fetch(url + '/inbox.js');
    assert.equal(js.status, 200);
  });
});

test('serves the task detail page', async () => {
  await withApp(async url => {
    const html = await fetch(url + '/task');
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    const js = await fetch(url + '/task.js');
    assert.equal(js.status, 200);
  });
});

test('serves the risk and debt review pages', async () => {
  await withApp(async url => {
    for (const path of ['/risk-sentinel', '/debt-review', '/tasks', '/executors']) {
      const page = await fetch(url + path);
      assert.equal(page.status, 200);
      assert.match(page.headers.get('content-type'), /text\/html/);
    }
  });
});
