const $ = id => document.getElementById(id);
const ACTIVE = new Set(['queued', 'routing', 'running', 'verifying', 'awaiting-close', 'blocked']);
const LABEL = {
  queued: '排队', routing: '选执行器', running: '执行中', verifying: '待验收',
  'awaiting-close': '待收尾', 'awaiting-approval': '待拍板', blocked: '阻塞',
  done: '完成', cancelled: '取消', failed: '失败',
};

function rel(iso) {
  if (!iso) return '';
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return minutes + ' 分钟前';
  if (minutes < 1440) return Math.round(minutes / 60) + ' 小时前';
  return Math.round(minutes / 1440) + ' 天前';
}
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
const dayOf = iso => iso ? new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '';
const localStamp = iso => iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '';
const localTime = iso => localStamp(iso).slice(11, 16);
const ACTION_LABEL = {
  created: '创建', dispatched: '派单', acknowledged: '领取', challenged: '挑战', approved: '拍板',
  executed: '执行', checked: '验收', closed: '收尾', cancelled: '取消', blocked: '阻塞',
  'apply-requested': '请求应用', applied: '应用', verified: '验收通过', failed: '失败', denied: '拒绝',
};

function row(item, onClick) {
  const el = document.createElement('div');
  el.className = 'row';
  const t = document.createElement('div');
  t.className = 't';
  const b = document.createElement('b');
  b.textContent = item.title;
  const s = document.createElement('span');
  s.textContent = [item.project, item.gate, item.executor?.kind || '未派单', rel(item.updated_at)].join(' · ');
  t.append(b, s);
  const tag = document.createElement('span');
  tag.className = 'tag ' + (ACTIVE.has(item.state) ? 'run' : item.state === 'awaiting-approval' ? 'warn' : '');
  tag.textContent = LABEL[item.state] || item.state;
  el.append(t, tag);
  if (onClick) el.addEventListener('click', onClick);
  return el;
}

function empty(target, text) {
  const el = document.createElement('div');
  el.className = 'empty';
  el.textContent = text;
  target.append(el);
}

async function load() {
  const response = await fetch('/work-items');
  if (response.status === 401) {
    location.replace('/login?next=' + encodeURIComponent('/dash'));
    return;
  }
  const data = await response.json();
  const items = data.items || [];
  const visible = items.filter(item => item.state !== 'cancelled');
  const running = visible.filter(item => item.state === 'running');
  const verifying = visible.filter(item => item.state === 'verifying');
  const blocked = visible.filter(item => item.state === 'blocked');
  const active = [...running, ...blocked];
  const approvals = visible.filter(item => item.state === 'awaiting-approval');
  const doneToday = visible.filter(item => item.state === 'done' && dayOf(item.updated_at) === today);

  $('focus-card').hidden = active.length === 0;
  $('approval-card').hidden = approvals.length === 0;

  $('sub').textContent = `${visible.length} 个任务 · ${running.length} 执行中 · ${verifying.length} 待验收 · ${approvals.length} 待拍板 · 今天完成 ${doneToday.length}`;

  const focus = $('focus-list');
  focus.innerHTML = '';
  $('focus-count').textContent = active.length + ' 个';
  if (!active.length) empty(focus, '没有进行中的任务');
  for (const item of active.slice(0, 4)) focus.append(row(item, () => location.href = '/task?id=' + item.id));

  const approvalList = $('approval-list');
  approvalList.innerHTML = '';
  $('approval-count').textContent = approvals.length + ' 件';
  if (!approvals.length) empty(approvalList, '没有等你拍板的事');
  for (const item of approvals) {
    const el = document.createElement('div');
    el.className = 'row';
    const t = document.createElement('div');
    t.className = 't';
    const b = document.createElement('b');
    b.textContent = item.title;
    const s = document.createElement('span');
    s.textContent = item.decision?.recommendation || '等待决策卡';
    t.append(b, s);
    const tag = document.createElement('span');
    tag.className = 'tag warn';
    tag.textContent = '去拍板';
    el.append(t, tag);
    el.addEventListener('click', () => location.href = '/decide?id=' + item.id);
    approvalList.append(el);
  }

  const exec = $('exec-list');
  exec.innerHTML = '';
  let agents = [];
  try {
    const response = await fetch('/agents');
    if (response.ok) agents = (await response.json()).agents || [];
  } catch { /* fall back to task grouping */ }
  if (agents.length) {
    for (const agent of agents) {
      const el = document.createElement('div');
      el.className = 'node';
      const avatar = document.createElement('div');
      avatar.className = 'avatar';
      avatar.textContent = 'AG';
      const info = document.createElement('div');
      info.className = 'info';
      const b = document.createElement('b');
      b.textContent = agent.label || agent.id;
      const span = document.createElement('span');
      const prefix = agent.label && agent.label !== agent.id ? agent.id + ' · ' : '';
      span.textContent = prefix + (agent.capabilities || []).join('/') + ' · ' + (agent.online ? (agent.current_task ? '执行 ' + agent.current_task : '空闲') : '离线 ' + rel(agent.last_seen));
      info.append(b, span);
      const tag = document.createElement('span');
      tag.className = 'tag ' + (agent.online ? 'run' : 'warn');
      tag.textContent = agent.online ? '在线' : '离线';
      el.append(avatar, info, tag);
      exec.append(el);
    }
  } else {
    const kinds = new Map();
    for (const item of visible) {
      const kind = item.executor?.kind || '未派单';
      if (!kinds.has(kind)) kinds.set(kind, []);
      kinds.get(kind).push(item);
    }
    if (!kinds.size) empty(exec, '还没有执行器记录');
    for (const [kind, list] of kinds) {
      const el = document.createElement('div');
      el.className = 'node';
      const avatar = document.createElement('div');
      avatar.className = 'avatar';
      avatar.textContent = kind.slice(0, 2).toUpperCase();
      const info = document.createElement('div');
      info.className = 'info';
      const b = document.createElement('b');
      b.textContent = kind === '未派单' ? '未派单任务' : kind;
      const span = document.createElement('span');
      span.textContent = list.length + ' 个任务 · ' + list.filter(item => ACTIVE.has(item.state)).length + ' 进行中';
      info.append(b, span);
      el.append(avatar, info);
      exec.append(el);
    }
  }

  const projects = new Map();
  for (const item of visible) {
    const key = item.project || '未归类';
    if (!projects.has(key)) projects.set(key, { total: 0, done: 0 });
    const entry = projects.get(key);
    entry.total++;
    if (item.state === 'done') entry.done++;
  }
  const projectList = $('project-list');
  projectList.innerHTML = '';
  if (!projects.size) empty(projectList, '没有项目');
  for (const [name, entry] of [...projects].sort((a, b) => b[1].total - a[1].total).slice(0, 5)) {
    const el = document.createElement('div');
    el.className = 'project';
    const b = document.createElement('b');
    b.textContent = name;
    const count = document.createElement('span');
    count.textContent = entry.done + '/' + entry.total;
    b.append(count);
    const track = document.createElement('div');
    track.className = 'track';
    const fill = document.createElement('i');
    fill.style.width = Math.round((entry.done / entry.total) * 100) + '%';
    track.append(fill);
    el.append(b, track);
    projectList.append(el);
  }

  const recent = $('recent-list');
  recent.innerHTML = '';
  const latest = [...visible].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, 5);
  if (!latest.length) empty(recent, '还没有记录');
  for (const item of latest) {
    const el = document.createElement('div');
    el.className = 'event';
    const time = document.createElement('span');
    time.className = 't';
    time.textContent = localTime(item.updated_at);
    const dot = document.createElement('span');
    dot.className = 'g';
    const text = document.createElement('span');
    text.textContent = item.title + ' · ' + (LABEL[item.state] || item.state);
    el.append(time, dot, text);
    recent.append(el);
  }

  const kpis = $('kpis');
  kpis.innerHTML = '';
  const stats = [
    ['今天完成', doneToday.length],
    ['执行中', running.length],
    ['待验收', verifying.length],
    ['待拍板', approvals.length],
  ];
  for (const [label, value] of stats) {
    const el = document.createElement('div');
    el.className = 'kpi';
    const b = document.createElement('b');
    b.textContent = value;
    const span = document.createElement('span');
    span.textContent = label;
    el.append(b, span);
    kpis.append(el);
  }

  let entries = [];
  try {
    const ledger = await fetch('/ledger');
    if (ledger.ok) entries = (await ledger.json()).entries || [];
  } catch { /* ledger is optional on this card */ }

  const ledgerList = $('ledger-list');
  ledgerList.innerHTML = '';
  const meaningful = entries.filter(entry => entry.action !== 'cancelled');
  const recentEntries = (meaningful.length ? meaningful : entries).slice(-6).reverse();
  if (!recentEntries.length) empty(ledgerList, '还没有台账');
  for (const entry of recentEntries) {
    const el = document.createElement('div');
    el.className = 'event';
    const time = document.createElement('span');
    time.className = 't';
    time.textContent = localTime(entry.at);
    const dot = document.createElement('span');
    dot.className = 'g';
    const text = document.createElement('span');
    text.textContent = entry.actor + ' · ' + (ACTION_LABEL[entry.action] || entry.action) + (entry.result ? ' · ' + String(entry.result).slice(0, 28) : '');
    el.append(time, dot, text);
    ledgerList.append(el);
  }

  const verify = $('verify-stats');
  verify.innerHTML = '';
  const verified = entries.filter(entry => entry.action === 'verified').length;
  const failed = entries.filter(entry => entry.action === 'failed').length;
  const challenged = entries.filter(entry => entry.action === 'challenged').length;
  for (const [label, value] of [['验收通过', verified], ['验收失败', failed], ['刻意挑战', challenged], ['台账条目', entries.length]]) {
    const el = document.createElement('div');
    el.className = 'kpi';
    const b = document.createElement('b');
    b.textContent = value;
    const span = document.createElement('span');
    span.textContent = label;
    el.append(b, span);
    verify.append(el);
  }

  let risks = [];
  try {
    const response = await fetch('/risks');
    if (response.ok) risks = (await response.json()).risks || [];
  } catch { /* the card stays empty if the scan fails */ }
  $('risk-count').textContent = risks.length + ' 条';
  const riskList = $('risk-list');
  riskList.innerHTML = '';
  if (!risks.length) empty(riskList, '五条规则都没响');
  for (const risk of risks.slice(0, 4)) {
    const el = document.createElement('div');
    el.className = 'row';
    el.addEventListener('click', () => location.href = '/task?id=' + risk.work_item_id);
    const t = document.createElement('div');
    t.className = 't';
    const b = document.createElement('b');
    b.textContent = risk.title;
    const span = document.createElement('span');
    span.textContent = risk.label + ' · ' + risk.detail;
    t.append(b, span);
    const tag = document.createElement('span');
    tag.className = 'tag ' + (risk.severity === 'high' ? 'warn' : '');
    tag.textContent = risk.rule;
    el.append(t, tag);
    riskList.append(el);
  }
}

async function version() {
  try {
    const data = await (await fetch('/version')).json();
    $('version').textContent = data.version;
  } catch { /* badge stays empty */ }
}

const compose = $('compose');
const composeText = $('compose-text');
const composeError = $('compose-err');

function openCompose() {
  compose.hidden = false;
  composeText.focus();
}
function closeCompose() {
  compose.hidden = true;
  composeError.textContent = '';
}
$('compose-open').addEventListener('click', openCompose);
$('compose-close').addEventListener('click', closeCompose);
$('compose-cancel').addEventListener('click', closeCompose);
compose.addEventListener('click', event => { if (event.target === compose) closeCompose(); });
if (new URLSearchParams(location.search).get('new') === '1') openCompose();

$('compose-create').addEventListener('click', async () => {
  const request = composeText.value.trim();
  if (!request) { composeError.textContent = '先写一句要做什么'; return; }
  const acceptance = $('compose-acceptance').value.trim() || '由我在任务详情里确认';
  const preset = $('compose-preset').value;
  const acceptanceEntry = preset
    ? { id: 'a1', text: '自动验收：' + preset, verify: 'auto', check: { command: preset } }
    : { id: 'a1', text: acceptance, verify: 'manual' };
  const title = request.split('\n')[0].slice(0, 48);
  const button = $('compose-create');
  button.disabled = true;
  composeError.textContent = '';
  try {
    const response = await fetch('/work-items', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title, request,
        project: $('compose-project').value.trim() || 'aipa-workbench',
        gate: $('compose-gate').value,
        phase: 'build', capability: 'code', space: 'work',
        acceptance: [acceptanceEntry],
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || response.status);
    location.href = '/task?id=' + body.id;
  } catch (error) {
    composeError.textContent = error.message;
    button.disabled = false;
  }
});

await version();
await load().catch(error => { $('sub').textContent = '加载失败：' + error.message; });
