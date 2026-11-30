import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../index.mjs';

test('debt can be accrued and repaid without a work item', async () => {
  const app = createApp({ adapter: { run: async () => ({}) } });
  const url = await app.listen();
  try {
    const accrue = await fetch(url + '/debt', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'accrue', summary: '看不懂状态机为什么这样设计', space: 'work' }),
    });
    assert.equal(accrue.status, 201);

    const afterAccrue = await (await fetch(url + '/debt')).json();
    assert.equal(afterAccrue.outstanding, 1);
    assert.equal(afterAccrue.entries[0].work_item_id, 'debt-log');

    const repay = await fetch(url + '/debt', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'repay', summary: '补了状态机测试' }),
    });
    assert.equal(repay.status, 201);
    const afterRepay = await (await fetch(url + '/debt')).json();
    assert.equal(afterRepay.outstanding, 0);
    assert.equal(afterRepay.repaid, 1);
  } finally {
    await app.close();
  }
});
