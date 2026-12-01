import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { backupDatabase } from '../backup.mjs';
import { Store, newWorkItem } from '../store.mjs';

test('backup produces a restorable gzip snapshot and prunes old copies', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-backup-'));
  const dbPath = join(dir, 'workbench.db');
  const store = new Store(dbPath);
  store.create(newWorkItem({ title: '备份测试', project: 'aipa-workbench', request: 'r', gate: 'L1', phase: 'build', acceptance: [{ id: 'a1', text: 'ok', verify: 'manual' }] }, 'test'));
  store.close();

  const out = join(dir, 'backups');
  const first = backupDatabase({ dbPath, outDir: out, keep: 2, now: new Date('2026-12-01T03:00:00Z') });
  assert.ok(existsSync(first.file));
  assert.equal(first.sha256.length, 64);

  const restoredPath = join(dir, 'restored.db');
  writeFileSync(restoredPath, gunzipSync(readFileSync(first.file)));
  const restored = new DatabaseSync(restoredPath);
  const row = restored.prepare('SELECT COUNT(*) AS count FROM work_items').get();
  restored.close();
  assert.equal(row.count, 1);

  backupDatabase({ dbPath, outDir: out, keep: 2, now: new Date('2026-12-02T03:00:00Z') });
  backupDatabase({ dbPath, outDir: out, keep: 2, now: new Date('2026-12-03T03:00:00Z') });
  assert.equal(readdirSync(out).filter(name => name.endsWith('.gz')).length, 2);
});
