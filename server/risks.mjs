// Risk sentinel: five deterministic rules over the current work items. No model calls, no timers
// inside; the caller decides when to scan. Every alert is explainable from the item alone.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const RULES = {
  'stale-running': { severity: 'high', label: '执行中超时' },
  'approval-waiting': { severity: 'medium', label: '拍板等待过久' },
  blocked: { severity: 'high', label: '任务阻塞' },
  'repeat-failure': { severity: 'medium', label: '重复失败' },
  'irreversible-pending': { severity: 'high', label: '不可逆待拍板' },
};

export function scanRisks({ store, now = Date.now() }) {
  const alerts = [];
  const push = (rule, item, detail, since) => {
    alerts.push({
      rule,
      severity: RULES[rule].severity,
      label: RULES[rule].label,
      work_item_id: item.id,
      title: item.title,
      detail,
      since,
    });
  };
  for (const item of store.list()) {
    const age = item.updated_at ? now - new Date(item.updated_at).getTime() : 0;
    if (item.state === 'running' && age > 30 * MINUTE) {
      push('stale-running', item, '执行超过 30 分钟没有更新', item.updated_at);
    }
    if (item.state === 'awaiting-approval' && age > 12 * HOUR) {
      push('approval-waiting', item, '等你拍板超过 12 小时', item.updated_at);
    }
    if (item.state === 'blocked') {
      push('blocked', item, '任务处于 blocked，需要处理', item.updated_at);
    }
    if ((item.failures || 0) >= 2) {
      push('repeat-failure', item, '失败 ' + item.failures + ' 次', item.updated_at);
    }
    if (item.state === 'awaiting-approval' && item.decision?.irreversible) {
      push('irreversible-pending', item, '不可逆动作正在等你拍板', item.updated_at);
    }
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity] || String(a.since).localeCompare(String(b.since)));
}
