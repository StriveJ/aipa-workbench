// SQLite backup: VACUUM INTO a consistent snapshot, gzip it, hash it, prune old copies.
// The workbench database is the only state that cannot be rebuilt; this is the cheapest insurance.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

export function backupDatabase({ dbPath, outDir, keep = 14, now = new Date() }) {
  if (!existsSync(dbPath)) throw new Error('database not found: ' + dbPath);
  mkdirSync(outDir, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '').replace('T', '-').slice(0, 15);
  const snapshotPath = join(outDir, 'snapshot-' + stamp + '.db');
  const target = join(outDir, 'workbench-' + stamp + '.db.gz');

  const db = new DatabaseSync(dbPath);
  try {
    db.exec("VACUUM INTO '" + snapshotPath.replaceAll("'", "''") + "'");
  } finally {
    db.close();
  }
  const raw = readFileSync(snapshotPath);
  const compressed = gzipSync(raw, { level: 9 });
  writeFileSync(target, compressed);
  rmSync(snapshotPath, { force: true });
  const sha256 = createHash('sha256').update(compressed).digest('hex');

  const files = readdirSync(outDir)
    .filter(name => /^workbench-.*\.db\.gz$/.test(name))
    .map(name => ({ name, at: statSync(join(outDir, name)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const file of files.slice(keep)) rmSync(join(outDir, file.name), { force: true });

  return { file: target, bytes: compressed.length, sha256, kept: Math.min(files.length, keep) };
}

export function listBackups(outDir) {
  if (!existsSync(outDir)) return [];
  return readdirSync(outDir)
    .filter(name => /^workbench-.*\.db\.gz$/.test(name))
    .map(name => {
      const info = statSync(join(outDir, name));
      return { name, bytes: info.size, at: new Date(info.mtimeMs).toISOString() };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}
