import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../index.mjs';

test('login page and passkey login options are public', async () => {
  const previous = process.env.WB_ACCESS_TOKEN;
  process.env.WB_ACCESS_TOKEN = 'test-token';
  const app = createApp({ adapter: { run: async () => ({}) } });
  const url = await app.listen();
  try {
    const page = await fetch(url + '/login');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);

    const options = await fetch(url + '/passkey/login/options', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(options.status, 200);
    const body = await options.json();
    assert.ok(body.flowId);
    assert.ok(body.options.challenge);
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.WB_ACCESS_TOKEN; else process.env.WB_ACCESS_TOKEN = previous;
  }
});
