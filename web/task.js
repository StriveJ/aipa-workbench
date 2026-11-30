const $ = id => document.getElementById(id);
const id = new URLSearchParams(location.search).get('id');
const LABEL = { queued: '排队', routing: '选执行器', running: '执行中', verifying: '待验收', 'awaiting-close': '待收尾', 'awaiting-approval': '待拍板', blocked: '阻塞', done: '已完成', cancelled: '已取消', failed: '失败' };
const ACTION_LABEL = {
  created: '创建', dispatched: '派单', acknowledged: '领取', challenged: '挑战', approved: '拍板',
  executed: '执行', checked: '验收', closed: '收尾', cancelled: '取消', blocked: '阻塞',
  'apply-requested': '请求应用', applied: '应用', verified: '验收通过', failed: '失败', denied: '拒绝',
};
const ACTOR_LABEL = { user: '你', workbench: '工作台', executor: '执行器', verifier: '验收' };
const localStamp = iso => iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '';

function chip(text, cls = '') {
  const el = document.createElement('span');
  el.className = 'chip ' + cls;
  el.textContent = text;
  return el;
}
function card(title) {
  const section = document.createElement('section');
  section.className = 'card';
  const h = document.createElement('h3');
  h.textContent = title;
  section.append(h);
  return section;
}
function pre(text) {
  const el = document.createElement('pre');
  el.textContent = text;
  return el;
}

async function act(action) {
  const role = ['pass', 'fail'].includes(action) ? 'verifier' : 'user';
  $('err').textContent = '';
  try {
    const response = await fetch('/work-items/' + id + '/' + action, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || response.status);
    location.reload();
  } catch (error) {
    $('err').textContent = error.message;
  }
}

function actionButton(label, action, cls = '') {
  const button = document.createElement('button');
  button.className = 'action ' + cls;
  button.textContent = label;
  button.addEventListener('click', () => act(action));
  return button;
}

async function load() {
  if (!id) { $('title').textContent = '缺少任务 id'; return; }
  const response = await fetch('/work-items/' + id);
  if (response.status === 401) {
    location.replace('/login?next=' + encodeURIComponent('/task?id=' + id));
    return;
  }
  if (!response.ok) { $('title').textContent = '任务不存在'; return; }
  const { item, ledger } = await response.json();
  document.title = item.title + ' · AIPA 工作台';
  $('title').textContent = item.title;

  const stateTag = $('state');
  stateTag.textContent = LABEL[item.state] || item.state;
  stateTag.className = 'tag ' + (item.state === 'awaiting-close' ? 'run' : ['verifying', 'blocked', 'awaiting-approval'].includes(item.state) ? 'warn' : '');

  const chips = $('chips');
  chips.innerHTML = '';
  for (const text of [item.project, item.gate, item.space, item.capability, item.executor?.kind, item.executor?.ref].filter(Boolean)) chips.append(chip(text));
  chips.append(chip('更新 ' + localStamp(item.updated_at).slice(0, 16)));

  if (item.state === 'awaiting-close') {
    $('banner').hidden = false;
    $('banner').textContent = '自动验收已通过。确认结果后点「完成」，任务进入 done 并写台账。';
  }

  const actions = $('actions');
  if (item.state === 'awaiting-close') {
    actions.append(actionButton('完成', 'close', 'primary'), actionButton('退回重做', 'reopen'));
  } else if (item.state === 'verifying') {
    actions.append(actionButton('通过', 'pass', 'primary'), actionButton('失败', 'fail', 'danger'));
  } else if (item.state === 'awaiting-approval') {
    const go = document.createElement('button');
    go.className = 'action primary';
    go.textContent = '去拍板';
    go.addEventListener('click', () => location.href = '/decide?id=' + id);
    actions.append(go);
  }
  if (['running', 'blocked'].includes(item.state)) actions.append(actionButton('重新排队', 'requeue'));
  if (['running', 'queued', 'blocked'].includes(item.state)) actions.append(actionButton('取消任务', 'cancel', 'danger'));

  const hasPatch = (item.artifacts || []).some(artifact => String(artifact.path || '').endsWith('patch.diff'));
  if (hasPatch && ['verifying', 'awaiting-close'].includes(item.state)) {
    if (item.apply_requested) {
      $('banner').hidden = false;
      $('banner').textContent = '已请求应用产物，等待家里 agent 执行；完成后台账会出现 applied。';
    } else {
      actions.append(actionButton('应用产物', 'apply'));
    }
  }

  const detail = $('detail');
  detail.innerHTML = '';

  const request = card('需求');
  const requestText = document.createElement('div');
  requestText.className = 'rec';
  requestText.textContent = item.request || '（没有写原始请求）';
  request.append(requestText);
  for (const entry of item.acceptance || []) {
    const row = document.createElement('div');
    row.className = 'step';
    const mark = document.createElement('span');
    mark.className = 'k';
    mark.textContent = entry.verify === 'auto' ? '自动' : '人工';
    const text = document.createElement('span');
    text.textContent = entry.text;
    row.append(mark, text);
    request.append(row);
  }
  detail.append(request);

  if (item.decision) {
    const section = card('决策');
    const rec = document.createElement('div');
    rec.textContent = '推荐：' + (item.decision.recommendation || '');
    const counter = document.createElement('div');
    counter.style.cssText = 'margin-top:6px;color:#f2c9c9;font-size:11px';
    counter.textContent = '反方：' + (item.decision.counterargument || '');
    section.append(rec, counter);
    detail.append(section);
  }

  if ((item.checks || []).length) {
    const section = card('验收检查');
    for (const check of item.checks) {
      const box = document.createElement('div');
      box.className = 'check';
      const b = document.createElement('b');
      b.textContent = (check.ok ? '通过 · ' : '失败 · ') + (check.id || 'check');
      const span = document.createElement('span');
      span.textContent = 'exit ' + check.exit_code + ' · ' + check.ms + 'ms · ' + check.command;
      box.append(b, span);
      if (check.output) box.append(pre(check.output));
      section.append(box);
    }
    detail.append(section);
  }

  if ((item.artifacts || []).length) {
    const section = card('产物（sha256）');
    for (const artifact of item.artifacts) {
      const row = document.createElement('div');
      row.className = 'art';
      const name = document.createElement('span');
      name.textContent = artifact.path.split('/').slice(-1)[0] + ' · ' + artifact.type + ' · ' + String(artifact.sha256 || '').slice(0, 12);
      const link = document.createElement('a');
      link.href = '/work-items/' + id + '/artifacts/' + encodeURIComponent(artifact.path.split('/').slice(-1)[0]);
      link.textContent = '查看';
      row.append(name, link);
      section.append(row);
    }
    detail.append(section);
  }

  if ((item.executions || []).length) {
    const section = card('执行记录');
    for (const execution of item.executions) {
      const head = document.createElement('div');
      head.className = 'step';
      const key = document.createElement('span');
      key.className = 'k';
      key.textContent = execution.id;
      const text = document.createElement('span');
      text.textContent = execution.executor + ' · ' + execution.result + ' · ' + localStamp(execution.started_at).slice(0, 16);
      head.append(key, text);
      section.append(head);
      const steps = execution.steps || [];
      const thoughts = steps.filter(step => String(step.summary || step.text || '').startsWith('[thought]'));
      for (const step of steps.filter(step => !thoughts.includes(step)).slice(-12)) {
        const row = document.createElement('div');
        row.className = 'step';
        const role = document.createElement('span');
        role.className = 'k';
        role.textContent = step.role || step.kind || '';
        const summary = document.createElement('span');
        summary.textContent = String(step.summary || step.text || '').slice(0, 180);
        row.append(role, summary);
        section.append(row);
      }
      if (thoughts.length) {
        const details = document.createElement('details');
        details.style.marginTop = '8px';
        const summary = document.createElement('summary');
        summary.style.cssText = 'font-size:10px;color:var(--muted);cursor:pointer';
        summary.textContent = '思考过程（' + thoughts.length + '）';
        details.append(summary, pre(thoughts.map(step => String(step.summary || '')).join('\n\n').slice(0, 4000)));
        section.append(details);
      }
    }
    detail.append(section);
  }

  const ledgerSection = card('台账');
  if (!ledger.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '暂无记录';
    ledgerSection.append(empty);
  }
  for (const entry of ledger) {
    const row = document.createElement('div');
    row.className = 'ledger';
    const time = document.createElement('span');
    time.textContent = localStamp(entry.at).slice(0, 19) + ' · ';
    row.append(time, document.createTextNode((ACTOR_LABEL[entry.actor] || entry.actor) + ' · ' + (ACTION_LABEL[entry.action] || entry.action) + (entry.result ? ' · ' + entry.result : '')));
    ledgerSection.append(row);
  }
  detail.append(ledgerSection);
}

load().catch(error => { $('title').textContent = '加载失败'; $('err').textContent = error.message; });
