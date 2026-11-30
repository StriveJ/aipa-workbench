import test from 'node:test';
import assert from 'node:assert/strict';
import { scanRisks } from '../risks.mjs';

test('the five sentinel rules fire on their own evidence', () => {
  const now = Date.now();
  const ago = minutes => new Date(now - minutes * 60_000).toISOString();
  const store = {
    list: () => [
      { id: 'a', title: '跑太久', state: 'running', updated_at: ago(45) },
      { id: 'b', title: '等拍板', state: 'awaiting-approval', updated_at: ago(13 * 60) },
      { id: 'c', title: '堵住', state: 'blocked', updated_at: ago(5), failures: 0 },
      { id: 'd', title: '反复失败', state: 'verifying', updated_at: ago(5), failures: 2 },
      { id: 'e', title: '不可逆', state: 'awaiting-approval', updated_at: ago(5), decision: { irreversible: true } },
    ],
  };
  const risks = scanRisks({ store, now });
  const rules = risks.map(risk => risk.rule).sort();
  assert.deepEqual(rules, ['approval-waiting', 'blocked', 'irreversible-pending', 'repeat-failure', 'stale-running']);
  assert.equal(risks[0].severity, 'high');
});

test('a quiet board produces no alerts', () => {
  const store = { list: () => [{ id: 'a', title: 'ok', state: 'done', updated_at: new Date().toISOString() }] };
  assert.deepEqual(scanRisks({ store }), []);
});
