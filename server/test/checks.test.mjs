import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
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
async function get(url, path) { return (await fetch(url + path)).json(); }

const task = (acceptance, overrides = {}) => ({
  title: '验收测试',
  project: 'aipa-workbench',
  request: '验证自动验收',
  gate: 'L1',
  phase: 'build',
  acceptance,
  ...overrides,
});

const noopAdapter = { run: async () => ({ sessionId: 'sess-noop', text: 'no-op', steps: [] }) };

test('automatic check passes and moves the task to awaiting-close', async () => {
  await withApp(async (url, app) => {
    const created = await post(url, '/work-items', task([
      { id: 'a1', text: '命令退出 0', verify: 'auto', check: { command: 'exit 0' } },
    ]));
    const run = await post(url, '/work-items/' + created.body.id + '/run', { role: 'user' });
    assert.equal(run.status, 202);
    await app.idle();
    const check = await post(url, '/work-items/' + created.body.id + '/check', { role: 'verifier' });
    assert.equal(check.status, 200);
    assert.equal(check.body.passed, true);
    assert.equal(check.body.item.state, 'awaiting-close');
    assert.ok(check.body.item.artifacts.some(artifact => artifact.source === 'verifier'));
  }, { adapter: noopAdapter });
});

test('automatic check failing keeps the task running and records the failure', async () => {
  await withApp(async (url, app) => {
    const created = await post(url, '/work-items', task([
      { id: 'a1', text: '命令退出 1', verify: 'auto', check: { command: 'exit 1' } },
    ]));
    await post(url, '/work-items/' + created.body.id + '/run', { role: 'user' });
    await app.idle();
    const check = await post(url, '/work-items/' + created.body.id + '/check', { role: 'verifier' });
    assert.equal(check.status, 200);
    assert.equal(check.body.passed, false);
    assert.equal(check.body.item.state, 'running');
    assert.equal(check.body.item.failures, 1);
  }, { adapter: noopAdapter });
});

test('check without automatic commands is refused', async () => {
  await withApp(async (url, app) => {
    const created = await post(url, '/work-items', task([
      { id: 'a1', text: '只能人工看', verify: 'manual' },
    ]));
    await post(url, '/work-items/' + created.body.id + '/run', { role: 'user' });
    await app.idle();
    const check = await post(url, '/work-items/' + created.body.id + '/check', { role: 'verifier' });
    assert.equal(check.status, 409);
  }, { adapter: noopAdapter });
});

test('run collects a git diff as an artifact when the working copy changes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-git-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@local'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'test'], { cwd: dir });
  writeFileSync(join(dir, 'base.txt'), 'base\n');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });

  const adapter = {
    run: async ({ cwd }) => {
      writeFileSync(join(cwd, 'base.txt'), 'base\nchanged\n');
      return { sessionId: 'sess-git', text: 'changed a file', steps: [] };
    },
  };
  await withApp(async (url, app) => {
    const created = await post(url, '/work-items', task([{ id: 'a1', text: '人工检查', verify: 'manual' }]));
    await post(url, '/work-items/' + created.body.id + '/run', { role: 'user', cwd: dir });
    await app.idle();
    const detail = await get(url, '/work-items/' + created.body.id);
    assert.equal(detail.item.state, 'verifying');
    assert.ok(detail.item.artifacts.some(artifact => artifact.type === 'diff'), 'diff artifact missing');
    assert.ok(detail.item.artifacts.every(artifact => artifact.sha256 && artifact.sha256.length === 64));
  }, { adapter });
});
