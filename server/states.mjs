export const PROTOCOL = '0.1';
export const TERMINAL = new Set(['done', 'failed', 'cancelled']);
export const MAX_FAILURES = 2;

// action -> allowed source states, target state (null = decided by the handler), roles
const RULES = {
  dispatch: { from: ['queued', 'blocked'], to: 'routing', roles: ['workbench'] },
  ack: { from: ['routing'], to: 'running', roles: ['executor'] },
  requestApproval: { from: ['running'], to: 'awaiting-approval', roles: ['workbench'] },
  verify: { from: ['running'], to: 'verifying', roles: ['verifier'] },
  pass: { from: ['verifying'], to: 'awaiting-close', roles: ['verifier'] },
  fail: { from: ['verifying'], to: null, roles: ['verifier'] },
  approve: { from: ['awaiting-approval'], to: null, roles: ['user'] },
  close: { from: ['awaiting-close'], to: 'done', roles: ['user'] },
  reopen: { from: ['awaiting-close'], to: 'running', roles: ['user'] },
  cancel: { from: null, to: 'cancelled', roles: ['user'] },
};

export function transition(item, action, input = {}) {
  const rule = RULES[action];
  if (!rule) throw fail(400, 'unknown action ' + action);
  const role = input.role;
  if (!role || !rule.roles.includes(role)) throw fail(403, 'role ' + (role || 'none') + ' cannot ' + action);
  if (TERMINAL.has(item.state)) throw fail(409, 'task already ' + item.state);
  const from = rule.from || Object.keys({ queued: 1, routing: 1, running: 1, verifying: 1, 'awaiting-approval': 1, 'awaiting-close': 1, blocked: 1 });
  if (!from.includes(item.state)) throw fail(409, 'cannot ' + action + ' from ' + item.state);

  if (action === 'fail') {
    item.failures = (item.failures || 0) + 1;
    item.state = item.failures > MAX_FAILURES ? 'awaiting-approval' : 'running';
    return item;
  }
  if (action === 'approve') {
    const resumeTo = input.resume_to || 'running';
    if (!['running', 'awaiting-close'].includes(resumeTo)) throw fail(400, 'bad resume_to ' + resumeTo);
    item.state = resumeTo;
    return item;
  }
  item.state = rule.to;
  return item;
}

export function isTerminal(state) { return TERMINAL.has(state); }

export function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}
