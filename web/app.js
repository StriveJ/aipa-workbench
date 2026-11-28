const $ = id => document.getElementById(id);
const api = async (path, options) => {
  const res = await fetch(path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || body.problems?.join('; ') || res.status);
  return body;
};
const post = (path, body) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

let items = [];
let currentId = null;
let timer = null;

const ACTIVE = new Set(['queued', 'routing', 'running', 'verifying', 'awaiting-close', 'blocked']);

function relativeTime(iso) {
  if (!iso) return '';
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return minutes < 1 ? '刚刚' : minutes + ' 分钟前';
}

function card(item) {
  const el = document.createElement('div');
  el.className = 'card';
  const h = document.createElement('h3');
  h.textContent = item.title;
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = [item.project, item.gate, item.executor?.kind || '未派单', item.state, relativeTime(item.updated_at)].join(' · ');
  el.append(h, meta);
  el.addEventListener('click', () => open(item.id));
  return el;
}

function renderList(target, list, emptyText) {
  target.innerHTML = '';
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = emptyText;
    target.append(empty);
    return;
  }
  for (const item of list) target.append(card(item));
}

function renderToday() {
  const approval = items.filter(item => item.state === 'awaiting-approval');
  const active = items.filter(item => ACTIVE.has(item.state));
  const done = items.filter(item => item.state === 'done').slice(0, 5);
  const project = $('project-filter').value;
  $('count-approval').textContent = approval.length;
  $('count-active').textContent = active.length;
  $('count-done').textContent = items.filter(item => item.state === 'done').length;
  renderList($('list-approval'), approval, '没有等你拍板的事');
  renderList($('list-active'), active, '当前没有进行中的任务');
  renderList($('list-done'), done, '今天还没有完成的任务');
  $('sub').textContent = `${items.length} 个任务 · ${active.length} 进行中${project ? ' · ' + project : ''}`;
}

function renderProjects(allItems) {
  const select = $('project-filter');
  const selected = select.value;
  const projects = [...new Set(allItems.map(item => (item.project || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const signature = projects.join('\u0000');
  if (select.dataset.signature !== signature) {
    select.innerHTML = '';
    const all = document.createElement('option');
    all.value = '';
    all.textContent = '全部项目';
    select.append(all);
    for (const project of projects) {
      const option = document.createElement('option');
      option.value = project;
      option.textContent = project;
      select.append(option);
    }
    select.dataset.signature = signature;
  }
  select.value = projects.includes(selected) ? selected : '';
  return select.value;
}

async function load() {
  try {
    const all = (await api('/work-items')).items;
    const project = renderProjects(all);
    items = project ? (await api('/work-items?project=' + encodeURIComponent(project))).items : all;
    renderToday();
    if (currentId) await open(currentId, true);
  } catch (error) {
    $('sub').textContent = '加载失败：' + error.message;
  }
  schedule();
}

function schedule() {
  clearTimeout(timer);
  if (items.some(item => ACTIVE.has(item.state))) timer = setTimeout(load, 3000);
}

function chip(text, green = false) {
  const el = document.createElement('span');
  el.className = green ? 'chip green' : 'chip';
  el.textContent = text;
  return el;
}

function stepRow(step) {
  const row = document.createElement('div');
  row.className = 'step';
  const time = document.createElement('span');
  time.className = 't';
  time.textContent = (step.at || '').slice(11, 16);
  const role = document.createElement('span');
  role.className = 'r';
  role.textContent = step.role === 'verifier' ? '验收' : '执行';
  const summary = document.createElement('span');
  summary.textContent = step.summary || '';
  row.append(time, role, summary);
  return row;
}

function actionButton(label, handler, primary = false) {
  const button = document.createElement('button');
  button.className = primary ? 'primary' : 'secondary';
  button.textContent = label;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await handler(); await load(); if (currentId) await open(currentId, true); }
    catch (error) { alert(error.message); }
    finally { button.disabled = false; }
  });
  return button;
}

function cwd() {
  return $('f-cwd').value.trim() || localStorage.getItem('wb-cwd') || '';
}

async function open(id, silent = false) {
  const body = await api('/work-items/' + id);
  currentId = id;
  if (!silent) {
    $('today').classList.add('hidden');
    $('detail').classList.remove('hidden');
    $('page-title').textContent = '任务';
  }
  const item = body.item;
  $('d-title').textContent = item.title;
  const chips = $('d-chips');
  chips.innerHTML = '';
  chips.append(chip(item.project, true), chip(item.gate), chip(item.executor?.kind || '未派单'), chip(item.state), chip('已用 ' + relativeTime(item.created_at)));

  const next = {
    queued: '等待派单', routing: '正在选择执行器', running: '执行器正在工作',
    verifying: '等待独立验收', 'awaiting-close': '等你确认收尾',
    'awaiting-approval': '等你拍板', blocked: '执行器不可用，需要你决定',
    done: '已完成', cancelled: '已取消',
  }[item.state] || item.state;
  $('d-next').textContent = next;

  const acceptance = $('d-acceptance');
  acceptance.innerHTML = '';
  for (const entry of item.acceptance || []) {
    const row = document.createElement('div');
    row.className = 'check';
    const box = document.createElement('span');
    box.className = 'box';
    const text = document.createElement('span');
    text.textContent = `${entry.text}（${entry.verify === 'auto' ? '自动' : '人工'}${entry.check ? ' · ' + entry.check.command : ''}）`;
    row.append(box, text);
    acceptance.append(row);
  }

  const checks = $('d-checks');
  checks.innerHTML = '';
  if (!(item.checks || []).length) checks.textContent = '暂无自动验收结果';
  for (const check of item.checks || []) {
    const row = document.createElement('div');
    row.className = 'check-result';
    const status = document.createElement('span');
    status.className = 'check-status ' + (check.ok ? 'pass' : 'fail');
    status.textContent = check.ok ? '通过' : '失败';
    const body = document.createElement('div');
    body.className = 'check-body';
    const command = document.createElement('div');
    command.className = 'check-command';
    command.textContent = check.command || '';
    const meta = document.createElement('div');
    meta.className = 'check-meta';
    meta.textContent = `${check.id || ''} · 退出码 ${check.exit}`;
    body.append(command, meta);
    row.append(status, body);
    checks.append(row);
  }

  const executions = $('d-executions');
  executions.innerHTML = '';
  for (const execution of item.executions || []) {
    const head = document.createElement('div');
    head.className = 'step';
    head.textContent = `${execution.executor} · ${execution.result} · ${execution.session_id || '无 session'}`;
    executions.append(head);
    for (const step of execution.steps || []) executions.append(stepRow(step));
  }

  const artifacts = $('d-artifacts');
  artifacts.innerHTML = '';
  if (!(item.artifacts || []).length) artifacts.textContent = '暂无产物';
  for (const artifact of item.artifacts || []) {
    const line = document.createElement('div');
    line.textContent = `${artifact.type} · ${artifact.path} · ${(artifact.sha256 || '').slice(0, 10)}`;
    artifacts.append(line);
  }

  const ledger = $('d-ledger');
  ledger.innerHTML = '';
  for (const entry of (body.ledger || []).slice(-12)) {
    const row = document.createElement('div');
    row.className = 'step';
    row.textContent = `${(entry.at || '').slice(11, 16)} ${entry.actor} ${entry.action} ${entry.result || ''}`;
    ledger.append(row);
  }

  const actions = $('d-actions');
  actions.innerHTML = '';
  if (item.state === 'queued' || item.state === 'blocked') {
    actions.append(actionButton(item.phase === 'build' ? '派单执行' : '方案未定稿', async () => {
      if (item.phase !== 'build') throw new Error('phase=' + item.phase + '，先定稿方案');
      await post('/work-items/' + item.id + '/run', { role: 'user', cwd: cwd() });
    }, true));
  }
  if (item.state === 'verifying') {
    actions.append(actionButton('跑验收', () => post('/work-items/' + item.id + '/check', { role: 'verifier', cwd: cwd() }), true));
  }
  if (item.state === 'awaiting-close') {
    actions.append(actionButton('退回执行', () => post('/work-items/' + item.id + '/reopen', { role: 'user' })));
    actions.append(actionButton('确认收尾', () => post('/work-items/' + item.id + '/close', { role: 'user' }), true));
  }
  if (item.state === 'awaiting-approval') {
    actions.append(actionButton('批准继续', () => post('/work-items/' + item.id + '/approve', { role: 'user', resume_to: 'running' }), true));
  }
  if (ACTIVE.has(item.state)) {
    actions.append(actionButton('取消', () => post('/work-items/' + item.id + '/cancel', { role: 'user' })));
  }
  if (!actions.children.length) actions.append(actionButton('返回今日', async () => { showToday(); }));
}

function showToday() {
  currentId = null;
  $('detail').classList.add('hidden');
  $('today').classList.remove('hidden');
  $('page-title').textContent = '今日';
  load();
}

$('back').addEventListener('click', showToday);
$('project-filter').addEventListener('change', load);
$('toggle-new').addEventListener('click', () => $('new-form').classList.toggle('hidden'));

$('create').addEventListener('click', async () => {
  const checkCommand = $('f-check').value.trim();
  const acceptance = $('f-acceptance').value.trim();
  const payload = {
    title: $('f-title').value.trim(),
    project: $('f-project').value.trim(),
    request: $('f-request').value.trim(),
    gate: $('f-gate').value,
    phase: 'build',
    acceptance: acceptance ? [{ id: 'a1', text: acceptance, verify: checkCommand ? 'auto' : 'manual', ...(checkCommand ? { check: { command: checkCommand } } : {}) }] : [],
  };
  try {
    await post('/work-items', payload);
    const dir = $('f-cwd').value.trim();
    if (dir) localStorage.setItem('wb-cwd', dir);
    $('new-form').classList.add('hidden');
    await load();
  } catch (error) {
    alert(error.message);
  }
});

try { const version = await api('/version'); $('version').textContent = version.version; } catch {}
$('f-cwd').value = localStorage.getItem('wb-cwd') || '';
load();

const initialId = new URLSearchParams(location.search).get('id');
if (initialId) open(initialId).catch(() => {});
