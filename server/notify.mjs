// WeCom notifications: a decision card must carry its counterargument into the push, otherwise the
// phone notification becomes the same comfortable summary the workbench exists to avoid.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function loadWecomConfig(root) {
  try {
    const value = JSON.parse(readFileSync(join(root, 'data', 'wecom.json'), 'utf8'));
    return { webhook: typeof value.webhook === 'string' ? value.webhook : '' };
  } catch {
    return { webhook: '' };
  }
}

function stamp() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return value.year + '-' + value.month + '-' + value.day + ' ' + value.hour + ':' + value.minute + ':' + value.second;
}

function decideLink(item, baseUrl) {
  // Plain link: the session comes from Passkey login, not from a token in the message.
  return baseUrl + '/decide?id=' + item.id;
}

function isLocalBaseUrl(value) {
  try {
    const host = new URL(value).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' ||
      /^192\.168\./.test(host) || /^10\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  } catch {
    return true;
  }
}

export function formatDecisionCard(item, { baseUrl = 'http://127.0.0.1:4318' } = {}) {
  const decision = item.decision || {};
  const percent = Math.round((decision.confidence ?? 0) * 100);
  const ruledOut = (decision.ruled_out || []).map(entry => '· ' + entry.option + '：' + entry.reason).join('\n');
  return [
    '**待你拍板：' + item.title + '**',
    '> 发送于 ' + stamp() + ' · ' + item.id,
    '> 推荐：' + (decision.recommendation || '（缺失）'),
    '> 把握：' + percent + '% · 错了的代价：' + (decision.cost_of_wrong || '未知'),
    '> <font color="warning">反方：' + (decision.counterargument || '（缺失）') + '</font>',
    ruledOut ? '> 已排除：\n' + ruledOut : '',
    '> 什么会改变结论：' + (decision.what_would_change || '（缺失）'),
    '> 入口：' + baseUrl,
    '[打开工作台拍板](' + decideLink(item, baseUrl) + ')',
  ].filter(Boolean).join('\n');
}

const TASK_STATE = {
  verifying: '待验收',
  'awaiting-close': '待收尾',
  blocked: '阻塞',
  done: '已完成',
};

export function formatTaskEvent(item, { baseUrl = 'http://127.0.0.1:4318' } = {}) {
  const execution = (item.executions || []).at(-1);
  const lastStep = (execution?.steps || []).at(-1);
  const result = execution?.text || lastStep?.summary || (item.checks || []).map(check => (check.ok ? '通过 ' : '失败 ') + check.id).join(' · ') || '—';
  return [
    '**任务' + (TASK_STATE[item.state] || item.state) + '：' + item.title + '**',
    '> 项目：' + (item.project || '未归类') + ' · ' + item.gate,
    '> 结果：' + String(result).slice(0, 200),
    '> 入口：' + baseUrl,
    '[打开任务](' + baseUrl + '/task?id=' + item.id + ')',
  ].join('\n');
}

export async function sendWeCom({ webhook, markdown }) {  if (!webhook) return { ok: false, skipped: true, reason: 'no webhook' };
  const response = await fetch(webhook, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ msgtype: 'markdown', markdown: { content: markdown } }),
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok && body.errcode === 0, status: response.status, errcode: body.errcode, errmsg: body.errmsg };
}

export function createNotifier({ root, webhook = loadWecomConfig(root).webhook, fetchImpl = fetch } = {}) {
  return {
    enabled: Boolean(webhook),
    async decision(item, options = {}) {
      if (!webhook) return { ok: false, skipped: true };
      const baseUrl = options.baseUrl || process.env.WB_PUBLIC_URL || 'http://127.0.0.1:4318';
      if (isLocalBaseUrl(baseUrl) && process.env.WB_NOTIFY_ALLOW_LOCAL !== '1') {
        return { ok: false, skipped: true, reason: 'local base url cannot be opened from a phone: ' + baseUrl };
      }
      const response = await fetchImpl(webhook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ msgtype: 'markdown', markdown: { content: formatDecisionCard(item, { ...options, baseUrl }) } }),
      });
      const body = await response.json().catch(() => ({}));
      return { ok: response.ok && body.errcode === 0, status: response.status, errcode: body.errcode };
    },
    async task(item, options = {}) {
      if (!webhook) return { ok: false, skipped: true };
      const baseUrl = options.baseUrl || process.env.WB_PUBLIC_URL || 'http://127.0.0.1:4318';
      if (isLocalBaseUrl(baseUrl) && process.env.WB_NOTIFY_ALLOW_LOCAL !== '1') {
        return { ok: false, skipped: true, reason: 'local base url' };
      }
      const response = await fetchImpl(webhook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ msgtype: 'markdown', markdown: { content: formatTaskEvent(item, { ...options, baseUrl }) } }),
      });
      const body = await response.json().catch(() => ({}));
      return { ok: response.ok && body.errcode === 0, status: response.status, errcode: body.errcode };
    },
    async test(options = {}) {
      if (!webhook) return { ok: false, skipped: true };
      const response = await fetchImpl(webhook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ msgtype: 'text', text: { content: 'AIPA 工作台：推送通道测试成功 ' + new Date().toISOString() } }),
      });
      const body = await response.json().catch(() => ({}));
      return { ok: response.ok && body.errcode === 0, status: response.status, errcode: body.errcode, errmsg: body.errmsg };
    },
  };
}
