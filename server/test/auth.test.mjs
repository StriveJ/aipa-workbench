import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../index.mjs';

test('access gate blocks API without the token and accepts header or cookie', async () => {
  const previous = process.env.WB_ACCESS_TOKEN;
  process.env.WB_ACCESS_TOKEN = 'test-token';
  const app = createApp({ adapter: { run: async () => ({}) } });
  const url = await app.listen();
  try {
    const denied = await fetch(url + '/work-items');
    assert.equal(denied.status, 401);

    const allowed = await fetch(url + '/work-items', { headers: { 'x-wb-token': 'test-token' } });
    assert.equal(allowed.status, 200);

    const exchange = await fetch(url + '/auth?k=test-token&next=/decide', { redirect: 'manual' });
    assert.equal(exchange.status, 302);
    const cookie = (exchange.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie.startsWith('wb_session='));
    const viaCookie = await fetch(url + '/work-items', { headers: { cookie } });
    assert.equal(viaCookie.status, 200);

    const bad = await fetch(url + '/auth?k=wrong');
    assert.equal(bad.status, 401);
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.WB_ACCESS_TOKEN; else process.env.WB_ACCESS_TOKEN = previous;
  }
});
