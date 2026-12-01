// CLI: node scripts/backup.mjs [--db data/workbench.db] [--out data/backups] [--keep 14]
import { join } from 'node:path';
import { backupDatabase } from '../server/backup.mjs';

const arg = (name, fallback) => {
  const index = process.argv.indexOf('--' + name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const root = process.cwd();
const dbPath = arg('db', join(root, 'data', 'workbench.db'));
const outDir = arg('out', join(root, 'data', 'backups'));
const keep = Number(arg('keep', 14));

const result = backupDatabase({ dbPath, outDir, keep });
console.log(JSON.stringify({ at: new Date().toISOString(), ...result }, null, 2));
