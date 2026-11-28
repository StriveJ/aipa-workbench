import { newWorkItem, validateCreate } from './store.mjs';
import { transition, TERMINAL } from './states.mjs';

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

export function createRouter({ store, version }) {
  return async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    try {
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


