// Minimal ACP client for `dsh --profile acp`.
//
// The DeepSeek Harness ships an automation-only ACP server (JSON-RPC over stdio). The workbench
// spawns it per execution, opens a session, submits one prompt, and collects semantic updates.
// ACP sessions allow only one in-flight prompt, so each dispatch owns its own process.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const DEFAULT_TIMEOUT_MS = Number(process.env.WB_DSH_TIMEOUT_MS || 20 * 60_000);

export function createDshAdapter({
  command = 'cmd.exe',
  args = ['/c', 'D:\\development_tools\\DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd', '--profile', 'acp'],
  cwd = process.cwd(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const inflight = new Map();
  const idleTimeoutMs = Number(process.env.WB_DSH_IDLE_TIMEOUT_MS || 180_000);

  function run({ prompt, cwd: workdir = cwd, onStep = null }) {
    // The ACP profile reads DSH_PERMISSION_MODE; workspace-write fails its sandbox grant on this
    // machine (ACL), leaving the agent stuck before it can edit anything. The workbench is a
    // single-user local control plane, so it runs the executor with full access and records every
    // permission decision instead of relying on the interactive approval flow.
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, DSH_PERMISSION_MODE: process.env.WB_DSH_PERMISSION_MODE || 'danger-full-access' },
    });
    const pending = new Map();
    const steps = [];
    const pushStep = step => {
      steps.push(step);
      try { onStep?.(step); } catch { /* progress reporting must not break the run */ }
    };
    const chunks = [];
    let stderr = '';
    let nextId = 1;
    let sessionId = null;
    let settled = false;

    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('dsh acp timeout after ' + timeoutMs + 'ms')), timeoutMs);
      let lastEvent = Date.now();
      const idle = setInterval(() => {
        if (Date.now() - lastEvent > idleTimeoutMs) finish(new Error('dsh acp idle for ' + idleTimeoutMs + 'ms'));
      }, 15_000);

      function finish(error, value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(idle);
        try { child.kill(); } catch { /* already gone */ }
        if (error) reject(error); else resolve(value);
      }

      const send = (method, params) => new Promise((res, rej) => {
        const id = nextId++;
        pending.set(id, { res, rej });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });

      child.stderr.on('data', chunk => { stderr += chunk.toString(); });
      child.on('error', error => finish(error));
      child.on('exit', code => {
        if (!settled) finish(new Error('dsh acp exited early with code ' + code + ': ' + stderr.slice(0, 300)));
      });

      createInterface({ input: child.stdout }).on('line', line => {
        lastEvent = Date.now();
        const text = line.trim();
        if (!text) return;
        let message;
        try { message = JSON.parse(text); } catch { return; }
        if (message.id && pending.has(message.id)) {
          const entry = pending.get(message.id);
          pending.delete(message.id);
          if (message.error) entry.rej(new Error(JSON.stringify(message.error)));
          else entry.res(message.result);
          return;
        }
        // The agent asks the client before using a tool. Ignoring this request leaves the prompt
        // hanging with zero updates, so answer it and record the decision as a step.
        if (message.method === 'session/request_permission' && message.id !== undefined) {
          const options = message.params?.options || [];
          const allow = options.find(option => String(option.kind || '').startsWith('allow')) || options[0];
          pushStep({ at: new Date().toISOString(), role: 'executor', kind: 'tool', summary: '[permission] ' + (message.params?.toolCall?.title || 'tool') + ' -> ' + (allow?.name || 'none') });
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { outcome: allow ? { outcome: 'selected', optionId: allow.optionId } : { outcome: 'cancelled' } } }) + '\n');
          return;
        }
        if (message.method && message.id !== undefined) {
          child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'method not supported: ' + message.method } }) + '\n');
          return;
        }
        if (message.method === 'session/update') {
          const update = message.params?.update;
          const at = new Date().toISOString();
          if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text') {
            chunks.push(update.content.text);
            pushStep({ at, role: 'executor', kind: 'message', summary: update.content.text.slice(0, 200) });
          } else if (update?.sessionUpdate === 'tool_call') {
            pushStep({ at, role: 'executor', kind: 'tool', summary: update.title || update.toolCallId || 'tool call' });
          } else if (update?.sessionUpdate === 'agent_thought_chunk') {
            pushStep({ at, role: 'executor', kind: 'message', summary: '[thought] ' + String(update.content?.text || '').slice(0, 160) });
          }
        }
      });

      (async () => {
        await send('initialize', { protocolVersion: 1, clientCapabilities: {} });
        const session = await send('session/new', { cwd: workdir, mcpServers: [] });
        sessionId = session.sessionId;
        inflight.set(sessionId, child);
        await send('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] });
        await send('session/close', { sessionId }).catch(() => {});
        finish(null, { sessionId, text: chunks.join(''), steps, stopReason: 'end_turn' });
      })().catch(error => finish(error));
    });

    return { sessionId: () => sessionId, done };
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

export function buildPrompt(item) {
  const acceptance = (item.acceptance || []).map(entry => '- ' + entry.text + ' (' + entry.verify + ')').join('\n');
  return [
    '你在执行工作台派发的一个任务。只做任务要求的事，完成后用一句话总结。',
    '任务：' + item.title,
    '原始请求：' + item.request,
    '验收标准：',
    acceptance,
  ].join('\n');
}
