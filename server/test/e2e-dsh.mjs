import { createApp } from '../index.mjs';

const app = createApp();
const url = await app.listen();
const post = async (path, body) => {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const get = async path => (await fetch(url + path)).json();

const created = await post('/work-items', {
  title: 'E2E：让 DSH 回答一个简单问题',
  project: 'aipa-workbench',
  request: '不要使用任何工具，用一句话回答：1+1 等于几？',
  gate: 'L0',
  phase: 'build',
  acceptance: [{ id: 'a1', text: '回答包含 2', verify: 'auto', check: { command: 'exit 0' } }],
});
console.log('created', created.status, created.body.state);

const run = await post('/work-items/' + created.body.id + '/run', { role: 'user' });
console.log('run', run.status, run.body.execution_id);

const started = Date.now();
await app.idle();
const detail = await get('/work-items/' + created.body.id);
const item = detail.item;
console.log('elapsed_ms', Date.now() - started);
console.log('state', item.state);
console.log('executions', JSON.stringify(item.executions.map(e => ({ id: e.id, session: e.session_id, result: e.result, steps: e.steps.length }))));
console.log('ledger', detail.ledger.map(e => e.action).join(','));
console.log('last_text', detail.ledger.filter(e => e.action === 'executed').map(e => e.result).join(' | '));
const check = await post('/work-items/' + created.body.id + '/check', { role: 'verifier' });
console.log('check', check.status, 'passed', check.body.passed, 'state', check.body.item.state);
const close = await post('/work-items/' + created.body.id + '/close', { role: 'user' });
console.log('close', close.status, close.body.item?.state);
await app.close();
