// Collect what an execution changed, so a task card can show evidence instead of a promise.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function git(cwd, args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 });
  } catch {
    return '';
  }
}

export function collectGitArtifacts({ cwd, workItemId, rootDir }) {
  const status = git(cwd, ['status', '--porcelain']);
  const diff = git(cwd, ['diff', '--no-color']);
  const staged = git(cwd, ['diff', '--cached', '--no-color']);
  const patch = (diff + '\n' + staged).trim();
  if (!status.trim() && !patch) return [];

  const dir = join(rootDir, workItemId);
  mkdirSync(dir, { recursive: true });
  const artifacts = [];
  const add = (type, name, text) => {
    const path = join(dir, name);
    writeFileSync(path, text, 'utf8');
    artifacts.push({
      id: 'art-' + (artifacts.length + 1),
      type,
      path,
      sha256: createHash('sha256').update(text).digest('hex'),
      source: 'dsh',
      verify: 'sha256',
    });
  };
  if (status.trim()) add('file', 'status.txt', status);
  if (patch) add('diff', 'patch.diff', patch + '\n');
  return artifacts;
}
