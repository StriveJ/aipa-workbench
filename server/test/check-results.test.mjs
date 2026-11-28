import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../index.mjs';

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

const task = acceptance => ({
  title: '验收结果持久化',
  project: 'aipa-workbench',
  request: '把 /check 返回的每条检查保存到 work_item.checks',
  gate: 'L1',
  phase: 'build',
  acceptance,
});

const noopAdapter = { run: async () => ({ sessionId: 'sess-noop', text: 'no-op', steps: [] }) };

async function readyToCheck(url, app, acceptance) {
  const created = await post(url, '/work-items', task(acceptance));
  assert.equal(created.status, 201);
  const run = await post(url, '/work-items/' + created.body.id + '/run', { role: 'user' });
  assert.equal(run.status, 202);
  await app.idle();
  return created.body.id;
}

test('/check persists every result with its command, exit code and pass flag', async () => {
  await withApp(async (url, app) => {
    const id = await readyToCheck(url, app, [
      { id: 'a1', text: '命令成功', verify: 'auto', check: { command: 'exit 0' } },
      { id: 'a2', text: '命令失败', verify: 'auto', check: { command: 'exit 3' } },
    ]);

    const check = await post(url, '/work-items/' + id + '/check', { role: 'verifier' });
    assert.equal(check.status, 200);
    assert.equal(check.body.passed, false);
    assert.equal(check.body.item.checks.length, 2);

    const detail = await get(url, '/work-items/' + id);
    assert.equal(detail.status, 200);
    const checks = detail.body.item.checks;
    assert.ok(Array.isArray(checks), 'work_item.checks should be an array');
    assert.equal(checks.length, 2);
    assert.deepEqual(
      checks.map(entry => [entry.id, entry.command, entry.exit, entry.ok]),
      [['a1', 'exit 0', 0, true], ['a2', 'exit 3', 3, false]],
    );
    assert.ok(checks.every(entry => typeof entry.artifact === 'string' && entry.artifact.length > 0));
  }, { adapter: noopAdapter });
});

test('a passing /check persists results and keeps them after the state advances', async () => {
  await withApp(async (url, app) => {
    const id = await readyToCheck(url, app, [
      { id: 'a1', text: '命令成功', verify: 'auto', check: { command: 'exit 0' } },
    ]);
    const check = await post(url, '/work-items/' + id + '/check', { role: 'verifier' });
    assert.equal(check.status, 200);
    assert.equal(check.body.passed, true);
    assert.equal(check.body.item.state, 'awaiting-close');
    const detail = await get(url, '/work-items/' + id);
    assert.equal(detail.body.item.checks.length, 1);
    assert.equal(detail.body.item.checks[0].id, 'a1');
    assert.equal(detail.body.item.checks[0].exit, 0);
    assert.equal(detail.body.item.checks[0].ok, true);
  }, { adapter: noopAdapter });
});

test('check results are persisted in the store and survive a reopen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-checks-'));
  const dbPath = join(dir, 'workbench.db');
  let id;
  const first = createApp({ dbPath, adapter: noopAdapter });
  const firstUrl = await first.listen();
  try {
    id = await readyToCheck(firstUrl, first, [
      { id: 'a1', text: '命令成功', verify: 'auto', check: { command: 'exit 0' } },
    ]);
    const check = await post(firstUrl, '/work-items/' + id + '/check', { role: 'verifier' });
    assert.equal(check.status, 200);
  } finally {
    await first.close();
  }

  const reopened = createApp({ dbPath });
  const reopenedUrl = await reopened.listen();
  try {
    const detail = await get(reopenedUrl, '/work-items/' + id);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.item.checks.length, 1);
    assert.equal(detail.body.item.checks[0].id, 'a1');
    assert.equal(detail.body.item.checks[0].exit, 0);
    assert.equal(detail.body.item.checks[0].ok, true);
  } finally {
    await reopened.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
