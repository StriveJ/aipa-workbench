// WorkBuddy executor adapter.
//
// WorkBuddy ships `@genie/agent-cli` (the `codebuddy` CLI). Its headless mode accepts a prompt with
// `-p` and emits `stream-json`, which this adapter turns into workbench steps. The CLI keeps its
// own login state: until the user signs in once, every run fails with "Authentication required".
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const DEFAULT_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_CLI = 'D:\\software\\WorkBuddy\\resources\\app.asar.unpacked\\cli\\dist\\codebuddy-lite-wb.mjs';

export function createWorkbuddyAdapter({
  command = 'node',
  cliPath = process.env.WB_CODEBUDDY_CLI || DEFAULT_CLI,
  model = process.env.WB_CODEBUDDY_MODEL || 'auto',
  permissionMode = 'bypassPermissions',
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const inflight = new Map();

  function run({ prompt, cwd = process.cwd() }) {
    const args = [cliPath, '-p', prompt, '--output-format', 'stream-json', '--permission-mode', permissionMode, '--model', model];
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stderr = '';
    let text = '';
    let finalText = '';
    let sessionId = null;
    let sawResult = false;
    const steps = [];

    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('workbuddy timeout after ' + timeoutMs + 'ms')), timeoutMs);
      function finish(error, value) {
        clearTimeout(timer);
        if (error) reject(error); else resolve(value);
      }

      child.stderr.on('data', chunk => { stderr += chunk.toString(); });
      child.on('error', error => finish(error));
      child.on('exit', code => {
        const combined = (finalText || text || '') + '\n' + stderr;
        if (/authentication required|please use \/login|not logged in/i.test(combined)) {
          return finish(new Error('WorkBuddy CLI needs a one-time login (open the CLI and use /login): ' + combined.trim().slice(0, 160)));
        }
        if (sawResult && (code === 0 || finalText)) return finish(null, { sessionId, text: finalText || text, steps });
        finish(new Error('workbuddy exited with code ' + code + ': ' + stderr.trim().slice(0, 300)));
      });

      createInterface({ input: child.stdout }).on('line', line => {
        const raw = line.trim();
        if (!raw) return;
        let event;
        try { event = JSON.parse(raw); } catch { return; }
        const at = new Date().toISOString();
        if (event.type === 'system' && event.subtype === 'init' && event.session_id) sessionId = event.session_id;
        if (event.type === 'assistant' && event.message?.content) {
          for (const block of event.message.content) {
            if (block.type === 'text' && block.text) {
              text += block.text;
              steps.push({ at, role: 'executor', kind: 'message', summary: block.text.slice(0, 200) });
            } else if (block.type === 'tool_use') {
              steps.push({ at, role: 'executor', kind: 'tool', summary: block.name + ' ' + JSON.stringify(block.input || {}).slice(0, 120) });
            }
          }
        }
        if (event.type === 'result') {
          sawResult = true;
          finalText = String(event.result || event.message || finalText || '');
          if (event.session_id) sessionId = event.session_id;
        }
      });
    });

    if (sessionId) inflight.set(sessionId, child);
    const handle = { done, sessionId: () => sessionId };
    done.finally(() => { if (sessionId) inflight.delete(sessionId); }).catch(() => {});
    return handle;
  }

  async function cancel(sessionId) {
    const child = inflight.get(sessionId);
    if (!child) return { ok: false, reason: 'unknown session' };
    child.kill();
    inflight.delete(sessionId);
    return { ok: true };
  }

  return { run, cancel };
}
