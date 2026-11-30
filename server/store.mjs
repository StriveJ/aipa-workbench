import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { PROTOCOL, isTerminal } from './states.mjs';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS work_items (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  work_item_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  basis TEXT,
  result TEXT,
  protocol TEXT NOT NULL,
  version TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_item ON ledger(work_item_id, at);
`;

export class Store {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec(SCHEMA);
  }

  create(item) {
    this.db.prepare('INSERT INTO work_items (id, data, updated_at) VALUES (?, ?, ?)')
      .run(item.id, JSON.stringify(item), item.updated_at);
    return item;
  }

  get(id) {
    const row = this.db.prepare('SELECT data FROM work_items WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) : null;
  }

  list(filter = {}) {
    const rows = this.db.prepare('SELECT data FROM work_items ORDER BY updated_at DESC').all();
    const items = rows.map(row => JSON.parse(row.data));
    return items.filter(item =>
      (!filter.state || item.state === filter.state) &&
      (!filter.project || item.project === filter.project) &&
      (!filter.phase || item.phase === filter.phase) &&
      (!filter.space || item.space === filter.space) &&
      (!filter.capability || item.capability === filter.capability));
  }

  update(item) {
    this.db.prepare('UPDATE work_items SET data = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(item), item.updated_at, item.id);
    return item;
  }

  appendLedger({ work_item_id, actor, action, basis = null, result = '', version }) {
    const entry = {
      id: 'lg-' + Date.now().toString(36) + '-' + randomUUID().slice(0, 6),
      at: new Date().toISOString(),
      work_item_id,
      actor,
      action,
      basis,
      result,
      protocol: PROTOCOL,
      version,
    };
    this.db.prepare('INSERT INTO ledger (id, at, work_item_id, actor, action, basis, result, protocol, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(entry.id, entry.at, entry.work_item_id, entry.actor, entry.action, entry.basis, entry.result, entry.protocol, entry.version);
    return entry;
  }

  ledger(workItemId) {
    const rows = workItemId
      ? this.db.prepare('SELECT * FROM ledger WHERE work_item_id = ? ORDER BY at ASC, id ASC').all(workItemId)
      : this.db.prepare('SELECT * FROM ledger ORDER BY at ASC, id ASC LIMIT 500').all();
    return rows;
  }

  putPasskey(credential) {
    this.db.prepare('INSERT OR REPLACE INTO passkeys (id, data, created_at) VALUES (?, ?, ?)')
      .run(credential.id, JSON.stringify(credential), new Date().toISOString());
    return credential;
  }

  listPasskeys() {
    return this.db.prepare('SELECT data FROM passkeys ORDER BY created_at ASC').all().map(row => JSON.parse(row.data));
  }

  getPasskey(id) {
    const row = this.db.prepare('SELECT data FROM passkeys WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) : null;
  }

  putAgent(agent) {
    const now = new Date().toISOString();
    this.db.prepare('INSERT OR REPLACE INTO agents (id, data, last_seen) VALUES (?, ?, ?)')
      .run(agent.id, JSON.stringify(agent), now);
    return agent;
  }

  listAgents() {
    return this.db.prepare('SELECT data, last_seen FROM agents ORDER BY last_seen DESC').all()
      .map(row => ({ ...JSON.parse(row.data), last_seen: row.last_seen }));
  }

  close() { this.db.close(); }
}

export function newWorkItem(input, version) {
  const now = new Date().toISOString();
  const day = now.slice(0, 10).replaceAll('-', '');
  return {
    id: 'wb-' + day + '-' + randomUUID().slice(0, 4),
    title: String(input.title || '').trim(),
    project: String(input.project || '').trim(),
    request: String(input.request || '').trim(),
    space: input.space === 'life' ? 'life' : 'work',
    challenge_level: input.challenge_level || 'radical',
    capability: input.capability || 'code',
    apply_requested: false,
    decision: null,
    acceptance: input.acceptance,
    gate: input.gate,
    phase: input.phase || 'planning',
    state: 'queued',
    executor: null,
    executions: [],
    artifacts: [],
    checks: [],
    approvals: [],
    rollback: null,
    failures: 0,
    version: PROTOCOL,
    created_at: now,
    updated_at: now,
    app_version: version,
  };
}

export function validateCreate(input) {
  const problems = [];
  for (const key of ['title', 'project', 'request']) if (!input[key] || !String(input[key]).trim()) problems.push(key + ' required');
  if (!['L0', 'L1', 'L2', 'L3'].includes(input.gate)) problems.push('gate must be L0..L3');
  if (input.space && !['work', 'life'].includes(input.space)) problems.push('space must be work|life');
  if (input.capability && !['code', 'device', 'doc', 'browser'].includes(input.capability)) problems.push('capability must be code|device|doc|browser');
  if (input.challenge_level && !['gentle', 'direct', 'radical'].includes(input.challenge_level)) problems.push('challenge_level must be gentle|direct|radical');
  if (!Array.isArray(input.acceptance) || input.acceptance.length === 0) problems.push('acceptance requires at least one item');
  if (Array.isArray(input.acceptance)) {
    for (const item of input.acceptance) {
      if (!item || !item.text) problems.push('acceptance item needs text');
      else if (!['auto', 'manual'].includes(item.verify)) problems.push('acceptance.verify must be auto or manual');
    }
  }
  return problems;
}

export { isTerminal };
