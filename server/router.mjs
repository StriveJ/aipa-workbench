import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { newWorkItem, validateCreate } from './store.mjs';
import { transition, TERMINAL } from './states.mjs';
import { collectGitArtifacts, saveAgentArtifacts } from './artifacts.mjs';
import { runChecks } from './checks.mjs';
import { serveStatic } from './static.mjs';
import { validateDecision } from './decision.mjs';
import { hasAccess, setSessionCookie, setupCode, tokenFromEnv } from './auth.mjs';
import { loginOptions, registrationOptions, verifyLogin, verifyRegistration } from './passkey.mjs';
import { agentAuthorized, claimNext, reportResult } from './agent.mjs';
import { scanRisks } from './risks.mjs';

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

export function createRouter({ store, version, adapters = null, adapter = null, inflight = new Set(), notifier = null, artifactsDir = 'data/artifacts', webDir = 'web' }) {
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

      if (url.pathname.startsWith('/agent/')) {
        if (!agentAuthorized(req)) return json(res, 401, { error: 'invalid agent token' });
        if (url.pathname === '/agent/ping' && req.method === 'GET') {
          return json(res, 200, { ok: true, version });
        }
        if (url.pathname === '/agent/next' && req.method === 'GET') {
          const capabilities = String(req.headers['x-agent-capabilities'] || '').split(',').map(value => value.trim()).filter(Boolean);
          const claimed = claimNext({ store, version, transition, device: String(req.headers['x-agent-device'] || 'home-agent'), capabilities });
          if (!claimed) return json(res, 204, {});
          return json(res, 200, { item: claimed.item, execution_id: claimed.execution_id });
        }
        if (url.pathname === '/agent/report' && req.method === 'POST') {
          const body = await readBody(req);
          const savedArtifacts = saveAgentArtifacts({ workItemId: body.id, artifacts: body.artifacts, rootDir: artifactsDir });
          const result = reportResult({
            store, version,
            id: body.id,
            executionId: body.execution_id,
            status: body.status === 'done' ? 'done' : 'failed',
            steps: body.steps,
            text: body.text,
            artifacts: savedArtifacts,
            checks: body.checks,
          });
          if (result.status === 200 && result.item && notifier && ['verifying', 'awaiting-close', 'blocked'].includes(result.item.state)) {
            const baseUrl = process.env.WB_PUBLIC_URL || 'http://127.0.0.1:4318';
            void notifier.task(result.item, { baseUrl }).catch(() => {});
          }
          return json(res, result.status, result.error ? { error: result.error } : { item: result.item });
        }
        if (url.pathname === '/agent/commands' && req.method === 'GET') {
          const commands = store.list({})
            .filter(item => item.apply_requested && (item.artifacts || []).some(artifact => String(artifact.path || '').endsWith('patch.diff')))
            .map(item => ({ id: item.id, name: 'patch.diff', requested_at: item.updated_at }));
          return json(res, 200, { commands });
        }
        if (url.pathname === '/agent/heartbeat' && req.method === 'POST') {
          const body = await readBody(req);
          const device = String(body.device || req.headers['x-agent-device'] || 'home-agent');
          const agent = store.putAgent({
            id: device,
            label: String(body.label || device),
            hostname: String(body.hostname || ''),
            capabilities: Array.isArray(body.capabilities) ? body.capabilities : [],
            current_task: body.current_task || null,
            sandbox: Boolean(body.sandbox),
          });
          return json(res, 200, { ok: true, agent });
        }
        if (url.pathname === '/agent/progress' && req.method === 'POST') {
          const body = await readBody(req);
          const item = store.get(body.id);
          if (!item) return json(res, 404, { error: 'work item not found' });
          const execution = (item.executions || []).find(entry => entry.id === body.execution_id);
          if (!execution) return json(res, 409, { error: 'execution not found' });
          execution.steps = Array.isArray(body.steps) ? body.steps.slice(0, 500) : execution.steps;
          item.updated_at = new Date().toISOString();
          store.update(item);
          return json(res, 200, { ok: true, steps: execution.steps.length });
        }
        if (url.pathname === '/agent/item' && req.method === 'GET') {
          const item = store.get(String(url.searchParams.get('id') || ''));
          if (!item) return json(res, 404, { error: 'work item not found' });
          return json(res, 200, { item });
        }
        if (url.pathname === '/agent/artifact' && req.method === 'GET') {
          const id = String(url.searchParams.get('id') || '');
          const name = basename(String(url.searchParams.get('name') || ''));
          const path = join(artifactsDir, id, name);
          if (!id || !name || !existsSync(path)) return json(res, 404, { error: 'artifact not found' });
          return json(res, 200, { name, content: readFileSync(path, 'utf8') });
        }
        if (url.pathname === '/agent/applied' && req.method === 'POST') {
          const body = await readBody(req);
          const item = store.get(body.id);
          if (!item) return json(res, 404, { error: 'work item not found' });
          item.apply_requested = false;
          item.updated_at = new Date().toISOString();
          store.update(item);
          store.appendLedger({
            work_item_id: item.id,
            actor: 'executor',
            action: 'applied',
            result: (body.ok ? 'patch applied: ' : 'apply failed: ') + String(body.text || '').slice(0, 200),
            version,
          });
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'unknown agent endpoint' });
      }

      if (url.pathname === '/auth') {
        const token = tokenFromEnv();
        const given = url.searchParams.get('k') || '';
        const next = url.searchParams.get('next') || '/';
        if (!token || given !== token) return json(res, 401, { error: 'invalid access token' });
        setSessionCookie(res, token);
        res.writeHead(302, { location: next });
        return res.end();
      }
      if (url.pathname === '/auth/setup-code' && req.method === 'POST') {
        const body = await readBody(req);
        const expected = setupCode();
        if (!expected || String(body.code || '').trim() !== expected) return json(res, 401, { error: 'invalid setup code' });
        setSessionCookie(res, tokenFromEnv());
        return json(res, 200, { ok: true });
      }
      const publicPath = url.pathname === '/version' || url.pathname.startsWith('/passkey/login/') || url.pathname === '/auth/setup-code';
      if (!publicPath && !hasAccess(req, url)) {
        if (req.method === 'GET' && !url.pathname.startsWith('/passkey/') && !url.pathname.startsWith('/work-items') && url.pathname !== '/debt' && url.pathname !== '/notify/test') {
          res.writeHead(302, { location: '/login?next=' + encodeURIComponent(url.pathname + url.search) });
          return res.end();
        }
        return json(res, 401, { error: 'unauthorized' });
      }

      if (url.pathname === '/passkey/login/options' && req.method === 'POST') {
        const { flowId, options } = await loginOptions(store);
        return json(res, 200, { flowId, options });
      }
      if (url.pathname === '/passkey/login/verify' && req.method === 'POST') {
        const body = await readBody(req);
        try {
          await verifyLogin(store, body);
          setSessionCookie(res, tokenFromEnv());
          return json(res, 200, { ok: true });
        } catch (error) {
          return json(res, 400, { error: error.message });
        }
      }
      if (url.pathname === '/passkey/register/options' && req.method === 'POST') {
        const { flowId, options } = await registrationOptions(store);
        return json(res, 200, { flowId, options });
      }
      if (url.pathname === '/passkey/register/verify' && req.method === 'POST') {
        const body = await readBody(req);
        try {
          const result = await verifyRegistration(store, body);
          return json(res, 200, { ok: true, id: result.id });
        } catch (error) {
          return json(res, 400, { error: error.message });
        }
      }
      if (req.method === 'GET' && url.pathname === '/version') {
        return json(res, 200, { version, protocol: '0.1' });
      }
      if (req.method === 'GET' && url.pathname === '/risks') {
        return json(res, 200, { risks: scanRisks({ store }) });
      }
      if (req.method === 'GET' && url.pathname === '/agents') {
        const now = Date.now();
        const agents = store.listAgents().map(agent => ({
          ...agent,
          online: now - new Date(agent.last_seen).getTime() < 90_000,
          load: store.list({}).filter(item => item.state === 'running' && item.executor?.ref === agent.id).length,
        }));
        return json(res, 200, { agents });
      }
      if (req.method === 'GET' && url.pathname === '/work-items') {
        const items = store.list({
          state: url.searchParams.get('state') || undefined,
          project: url.searchParams.get('project') || undefined,
          phase: url.searchParams.get('phase') || undefined,
          space: url.searchParams.get('space') || undefined,
        });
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
      if (url.pathname === '/notify/test' && req.method === 'POST') {
        if (!notifier) return json(res, 501, { error: 'no notifier configured' });
        const result = await notifier.test();
        return json(res, result.ok ? 200 : 502, result);
      }
      if (url.pathname === '/debt' && req.method === 'GET') {
        const space = url.searchParams.get('space') || undefined;
        const entries = store.ledger();
        const items = new Map(store.list().map(entry => [entry.id, entry]));
        const scoped = entries.filter(entry => (entry.action === 'debt-accrued' || entry.action === 'debt-repaid') && (!space || (items.get(entry.work_item_id)?.space || entry.basis || 'work') === space));
        const accrued = scoped.filter(entry => entry.action === 'debt-accrued').length;
        const repaid = scoped.filter(entry => entry.action === 'debt-repaid').length;
        return json(res, 200, { accrued, repaid, outstanding: Math.max(0, accrued - repaid), cleared: accrued <= repaid, entries: scoped.slice(-50) });
      }
      if (url.pathname === '/debt' && req.method === 'POST') {
        const body = await readBody(req);
        if (!['accrue', 'repay'].includes(body.action)) return json(res, 400, { error: 'action must be accrue|repay' });
        let debtItem = null;
        if (body.work_item_id) {
          debtItem = store.get(body.work_item_id);
          if (!debtItem) return json(res, 404, { error: 'work item not found' });
        }
        const entry = store.appendLedger({
          work_item_id: debtItem ? debtItem.id : 'debt-log',
          actor: body.action === 'accrue' ? 'executor' : 'user',
          action: body.action === 'accrue' ? 'debt-accrued' : 'debt-repaid',
          basis: debtItem ? (debtItem.space || 'work') : (body.space === 'life' ? 'life' : 'work'),
          result: String(body.summary || '').slice(0, 300),
          version,
        });
        return json(res, 201, { entry });
      }
      if (parts[0] === 'work-items' && parts[1]) {
        const id = parts[1];
        const item = store.get(id);
        if (!item) return json(res, 404, { error: 'work item not found', id });
        if (req.method === 'GET' && parts.length === 2) {
          return json(res, 200, { item, ledger: store.ledger(id) });
        }
        if (req.method === 'GET' && parts[2] === 'artifacts' && parts[3]) {
          const name = basename(decodeURIComponent(parts[3]));
          const path = join(artifactsDir, id, name);
          if (!existsSync(path)) return json(res, 404, { error: 'artifact not found' });
          res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
          return res.end(readFileSync(path));
        }
        if (req.method === 'POST' && parts[2] === 'requeue') {
          if (!['running', 'blocked'].includes(item.state)) return json(res, 409, { error: 'cannot requeue from ' + item.state });
          const execution = (item.executions || []).at(-1);
          if (execution && execution.result === 'running') {
            execution.result = 'aborted';
            execution.ended_at = new Date().toISOString();
          }
          item.state = 'queued';
          item.executor = null;
          item.updated_at = new Date().toISOString();
          store.update(item);
          store.appendLedger({ work_item_id: id, actor: 'user', action: 'requeued', result: '-> queued (agent lost or restarted)', version });
          return json(res, 200, { item });
        }
        if (req.method === 'POST' && parts[2] === 'apply') {
          const hasPatch = (item.artifacts || []).some(artifact => String(artifact.path || '').endsWith('patch.diff'));
          if (!hasPatch) return json(res, 409, { error: 'this task has no patch.diff artifact' });
          item.apply_requested = true;
          item.updated_at = new Date().toISOString();
          store.update(item);
          store.appendLedger({ work_item_id: id, actor: 'user', action: 'apply-requested', result: 'waiting for home agent', version });
          return json(res, 202, { item });
        }
        if (req.method === 'POST' && parts[2] === 'request-approval') {
          const body = await readBody(req);
          const problems = validateDecision(body.decision);
          if (problems.length) return json(res, 400, { error: 'invalid decision card', problems });
          transition(item, 'requestApproval', { role: 'workbench' });
          item.decision = body.decision;
          item.updated_at = new Date().toISOString();
          store.update(item);
          store.appendLedger({ work_item_id: id, actor: 'workbench', action: 'challenged', result: body.decision.recommendation.slice(0, 200), version });
          if (notifier) {
            const baseUrl = process.env.WB_PUBLIC_URL || 'http://127.0.0.1:4318';
            void notifier.decision(item, { baseUrl }).catch(() => {});
          }
          return json(res, 200, { item });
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


