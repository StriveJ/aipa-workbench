// Independent verification: the verifier runs each automatic acceptance check itself and records
// the raw output, instead of trusting the executor's summary.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEFAULT_TIMEOUT_MS = 10 * 60_000;

function runCommand(command, cwd, timeoutMs) {
  try {
    const output = execFileSync('cmd.exe', ['/c', command], {
      cwd, encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    return { code: 0, output: String(output) };
  } catch (error) {
    return {
      code: typeof error.status === 'number' ? error.status : 1,
      output: String(error.stdout || '') + String(error.stderr || '') + (error.message || ''),
    };
  }
}

export function runChecks({ item, defaultCwd, rootDir, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const checks = (item.acceptance || []).filter(entry => entry.verify === 'auto' && entry.check && entry.check.command);
  if (!checks.length) return { ran: false, passed: false, results: [], artifacts: [] };
  const dir = join(rootDir, item.id, 'checks');
  mkdirSync(dir, { recursive: true });
  const results = [];
  const artifacts = [];
  let passed = true;
  checks.forEach((entry, index) => {
    const cwd = entry.check.cwd || defaultCwd || process.cwd();
    const result = runCommand(entry.check.command, cwd, timeoutMs);
    const text = `$ ${entry.check.command}\n[cwd] ${cwd}\n[exit] ${result.code}\n\n${result.output}`;
    const path = join(dir, `check-${index + 1}.log`);
    writeFileSync(path, text, 'utf8');
    artifacts.push({
      id: 'art-check-' + (index + 1),
      type: 'log',
      path,
      sha256: createHash('sha256').update(text).digest('hex'),
      source: 'verifier',
      verify: 'sha256',
    });
    if (result.code !== 0) passed = false;
    results.push({ id: entry.id, text: entry.text, command: entry.check.command, exit: result.code, ok: result.code === 0, artifact: path });
  });
  return { ran: true, passed, results, artifacts };
}
