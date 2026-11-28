import { newWorkItem, validateCreate } from './store.mjs';
import { transition, TERMINAL } from './states.mjs';
import { collectGitArtifacts } from './artifacts.mjs';
import { runChecks } from './checks.mjs';
import { serveStatic } from './static.mjs';

export const LEDGER_ACTION = {
  dispatch: 'dispatched',
  ack: 'acknowledged',
  requestApproval: 'requested-approval',
  verify: 'verified',
  pass: 'verified',
  fail: 'failed',
  approve: 'approved',
  close: 'closed',
  reopen: 'reopened',
  cancel: 'cancelled',
};

const ACTIONS = new Set(Object.keys(LEDGER_ACTION));

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) throw Object.assign(new Error('body too large'), { status: 413 });
  }
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw Object.assign(new Error('invalid json'), { status: 400 }); }
}

export function createRouter({ store, version, adapters = null, adapter = null, inflight = new Set(), artifactsDir = 'data/artifacts', webDir = 'web' }) {
  const runners = adapters || (adapter ? { dsh: adapter } : {});
  const staticHandler = serveStatic({ webDir });
  const promptFor = item => {
    const acceptance = (item.acceptance || []).map(entry => '- ' + entry.text + ' (' + entry.verify + ')').join('\n');
    return ['你在执行工作台派发的一个任务。只做任务要求的事，完成后用一句话总结。', '任务：' + item.title, '原始请求：' + item.request, '验收标准：', acceptance].join('\n');
  };

  return async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    try {
      if (staticHandler(req, res)) return;
      if (req.method === 'GET' && url.pathname === '/version') {
        return json(res, 200, { version, protocol: '0.1' });
      }
      if (req.method === 'GET' && url.pathname === '/work-items') {
        const items = store.list({ state: url.searchParams.get('state') || undefined, project: url.searchParams.get('project') || undefined, phase: url.searchParams.get('phase') || undefined });
        return json(res, 200, { items, count: items.length });
      }
      if (req.method === 'POST' && url.pathname === '/work-items') {
        const body = await readBody(req);
        const problems = validateCreate(body);
        if (problems.length) return json(res, 400, { error: 'invalid work item', problems });
        const item = store.create(newWorkItem(body, version));
        store.appendLedger({ work_item_id: item.id, actor: 'user', action: 'created', result: item.title, version });
        return json(res, 201, item);
      }
      if (req.method === 'GET' && url.pathname === '/ledger') {
        return json(res, 200, { entries: store.ledger(url.searchParams.get('work_item_id') || undefined) });
      }
      if (parts[0] === 'work-items' && parts[1]) {
        const id = parts[1];
        const item = store.get(id);
        if (!item) return json(res, 404, { error: 'work item not found', id });
        if (req.method === 'GET' && parts.length === 2) {
          return json(res, 200, { item, ledger: store.ledger(id) });
        }
        if (req.method === 'POST' && parts[2] === 'run') {
          const body = await readBody(req);
          const kind = String(body.executor || 'dsh');
          const runner = runners[kind];
          if (!runner) return json(res, 501, { error: 'executor not available: ' + kind });
          if (item.phase !== 'build') return json(res, 409, { error: 'plan not finalized; phase=' + item.phase });
          if (!['queued', 'blocked'].includes(item.state)) return json(res, 409, { error: 'cannot run from ' + item.state });
          transition(item, 'dispatch', { role: 'workbench' });
          const execution = { id: 'ex-' + (item.executions.length + 1), executor: kind, started_at: new Date().toISOString(), result: 'running', steps: [] };
          item.executions.push(execution);
          item.executor = { kind, ref: 'local' };
          item.state = 'running';
          item.updated_at = new Date().toISOString();
          store.update(item);
          store.appendLedger({ work_item_id: id, actor: 'workbench', action: 'dispatched', result: kind + ' session starting', version });
          const job = (async () => {
            try {
              const handle = runner.run({ prompt: promptFor(item), cwd: body.cwd });
              const result = handle && handle.done ? await handle.done : await handle;
              const fresh = store.get(id);
              const target = (fresh.executions || []).find(entry => entry.id === execution.id);
              if (target) {
                target.session_id = result.sessionId;
                target.ended_at = new Date().toISOString();
                target.result = 'done';
                target.steps = result.steps || [];
              }
              fresh.state = 'verifying';
              fresh.updated_at = new Date().toISOString();
              if (body.cwd) {
                const collected = collectGitArtifacts({ cwd: body.cwd, workItemId: id, rootDir: artifactsDir });
                if (collected.length) fresh.artifacts.push(...collected);
              }
              store.update(fresh);
              store.appendLedger({ work_item_id: id, actor: 'executor', action: 'executed', result: String(result.text || '').slice(0, 300), version });
            } catch (error) {
              const fresh = store.get(id);
              const target = (fresh.executions || []).find(entry => entry.id === execution.id);
              if (target) { target.ended_at = new Date().toISOString(); target.result = 'failed'; }
              fresh.state = 'blocked';
              fresh.updated_at = new Date().toISOString();
              store.update(fresh);
              store.appendLedger({ work_item_id: id, actor: 'executor', action: 'blocked', result: error.message.slice(0, 300), version });
            }
          })();
          inflight.add(job);
          job.finally(() => inflight.delete(job));
          return json(res, 202, { item, execution_id: execution.id });
        }
        if (req.method === 'POST' && parts[2] === 'check') {
          const body = await readBody(req);
          if (item.state !== 'verifying') return json(res, 409, { error: 'cannot check from ' + item.state });
          const check = runChecks({ item, defaultCwd: body.cwd, rootDir: artifactsDir });
          if (!check.ran) return json(res, 409, { error: 'no automatic acceptance checks' });
          item.artifacts.push(...check.artifacts);
          item.checks = check.results;
          transition(item, check.passed ? 'pass' : 'fail', { role: 'verifier' });
          item.updated_at = new Date().toISOString();
          store.update(item);
          store.appendLedger({
            work_item_id: id,
            actor: 'verifier',
            action: check.passed ? 'verified' : 'failed',
            result: check.results.map(result => result.id + ':' + result.exit).join(' '),
            version,
          });
          return json(res, 200, { item, passed: check.passed, results: check.results });
        }
        if (req.method === 'POST' && parts[2] && ACTIONS.has(parts[2])) {
          const action = parts[2];
          const body = await readBody(req);
          const before = item.state;
          if (TERMINAL.has(before)) return json(res, 409, { error: 'task already ' + before });
          transition(item, action, body);
          item.updated_at = new Date().toISOString();
          if (action === 'approve') {
            item.approvals.push({
              id: 'ap-' + (item.approvals.length + 1),
              scope: body.scope || 'L2',
              options: body.options || ['allow', 'deny'],
              decision: 'allow',
              by: body.role,
              at: item.updated_at,
              basis: body.basis || null,
            });
          }
          store.update(item);
          store.appendLedger({
            work_item_id: id,
            actor: body.role,
            action: LEDGER_ACTION[action],
            basis: body.basis || null,
            result: before + ' -> ' + item.state,
            version,
          });
          return json(res, 200, { item });
        }
      }
      return json(res, 404, { error: 'not found' });
    } catch (error) {
      const status = error.status || 500;
      if (parts[0] === 'work-items' && parts[1] && status !== 500) {
        try {
          store.appendLedger({ work_item_id: parts[1], actor: 'unknown', action: 'denied', result: error.message, version });
        } catch { /* ledger must not mask the original error */ }
      }
      return json(res, status, { error: error.message });
    }
  };
}


