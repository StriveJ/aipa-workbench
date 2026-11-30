// Executor bridge: a home agent claims queued work from the cloud, runs it locally, and reports
// back. The agent authenticates with its own token, never the user's Passkey session.
import { randomUUID } from 'node:crypto';

export function agentToken() {
  return process.env.WB_AGENT_TOKEN || '';
}

export function agentAuthorized(req) {
  const expected = agentToken();
  if (!expected) return false;
  const given = req.headers['x-agent-token'];
  return typeof given === 'string' && given === expected;
}

export function promptFor(item) {
  const acceptance = (item.acceptance || []).map(entry => '- ' + entry.text + ' (' + entry.verify + ')').join('\n');
  return ['你在执行工作台派发的一个任务。只做任务要求的事，完成后用一句话总结。', '任务：' + item.title, '原始请求：' + item.request, '验收标准：', acceptance].join('\n');
}

export function claimNext({ store, version, transition, device = 'home-agent', capabilities = [] }) {
  const queued = store.list({ state: 'queued' })
    .filter(item => !capabilities.length || capabilities.includes(item.capability || 'code'))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const item = queued[0];
  if (!item) return null;
  transition(item, 'dispatch', { role: 'workbench' });
  transition(item, 'ack', { role: 'executor' });
  const execution = {
    id: 'ex-' + (item.executions.length + 1),
    executor: 'native',
    device,
    started_at: new Date().toISOString(),
    result: 'running',
    steps: [],
  };
  item.executions.push(execution);
  item.executor = { kind: 'native', ref: device };
  item.updated_at = new Date().toISOString();
  store.update(item);
  store.appendLedger({ work_item_id: item.id, actor: 'workbench', action: 'dispatched', result: 'agent ' + device + ' claimed', version });
  store.appendLedger({ work_item_id: item.id, actor: 'executor', action: 'acknowledged', result: 'running on ' + device, version });
  return { item, execution_id: execution.id };
}

export function reportResult({ store, version, id, executionId, status, steps, text, artifacts, checks }) {
  const item = store.get(id);
  if (!item) return { status: 404, error: 'work item not found' };
  const execution = (item.executions || []).find(entry => entry.id === executionId);
  if (!execution) return { status: 409, error: 'execution not found' };
  execution.ended_at = new Date().toISOString();
  execution.result = status === 'done' ? 'done' : 'failed';
  execution.steps = Array.isArray(steps) ? steps.slice(0, 500) : [];
  execution.session_id = execution.session_id || randomUUID();
  if (Array.isArray(artifacts) && artifacts.length) item.artifacts.push(...artifacts);
  if (Array.isArray(checks) && checks.length) item.checks = checks.slice(0, 20);
  item.updated_at = new Date().toISOString();
  if (status === 'done') {
    item.state = 'verifying';
    // Command checks that all pass move the task to awaiting-close; manual checks still need a human.
    const commandChecks = (item.checks || []).filter(check => check.ok !== undefined);
    const manualPending = (item.acceptance || []).some(entry => entry.verify === 'manual' && !entry.check?.command);
    if (commandChecks.length && commandChecks.every(check => check.ok) && !manualPending) item.state = 'awaiting-close';
    store.update(item);
    store.appendLedger({ work_item_id: id, actor: 'executor', action: 'executed', result: String(text || '').slice(0, 300), version });
    if (commandChecks.length) {
      store.appendLedger({
        work_item_id: id,
        actor: 'verifier',
        action: 'checked',
        result: commandChecks.map(check => (check.ok ? 'pass' : 'fail') + ':' + (check.id || 'check')).join(','),
        version,
      });
    }
  } else {
    item.state = 'blocked';
    store.update(item);
    store.appendLedger({ work_item_id: id, actor: 'executor', action: 'blocked', result: String(text || 'executor failed').slice(0, 300), version });
  }
  return { status: 200, item };
}
