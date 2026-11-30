const $ = id => document.getElementById(id);
const LABEL = { queued: '排队', routing: '选执行器', running: '执行中', verifying: '待验收', 'awaiting-close': '待收尾', 'awaiting-approval': '待拍板', blocked: '阻塞', done: '已完成', cancelled: '已取消', failed: '失败' };
const localStamp = iso => iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '';
const FILTERS = [
  ['all', '全部'], ['awaiting-approval', '待拍板'], ['running', '执行中'],
  ['verifying', '待验收'], ['awaiting-close', '待收尾'], ['done', '已完成'], ['cancelled', '已取消'],
];
let items = [];
let filter = 'all';

function renderChips() {
  const chips = $('chips');
  chips.innerHTML = '';
  for (const [key, label] of FILTERS) {
    const button = document.createElement('button');
    button.className = 'chip2 ' + (filter === key ? 'on' : '');
    button.textContent = label;
    button.addEventListener('click', () => { filter = key; renderChips(); render(); });
    chips.append(button);
  }
}

function render() {
  const query = $('search').value.trim().toLowerCase();
  const project = $('project').value;
  const list = $('list');
  list.innerHTML = '';
  const visible = items.filter(item => {
    if (filter === 'all' && item.state === 'cancelled') return false;
    if (filter !== 'all' && item.state !== filter) return false;
    if (project && item.project !== project) return false;
    if (query && !((item.title + ' ' + item.project + ' ' + item.request).toLowerCase().includes(query))) return false;
    return true;
  });
  $('count').textContent = visible.length + ' 条';
  if (!visible.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '没有符合条件的任务';
    list.append(empty);
    return;
  }
  for (const item of visible) {
    const link = document.createElement('a');
    link.className = 'item';
    link.href = '/task?id=' + item.id;
    const t = document.createElement('div');
    t.className = 't';
    const title = document.createElement('b');
    title.textContent = item.title;
    const meta = document.createElement('span');
    meta.textContent = [item.project, item.gate, item.executor?.ref || '未派单', localStamp(item.updated_at).slice(0, 16)].filter(Boolean).join(' · ');
    t.append(title, meta);
    const tag = document.createElement('span');
    tag.className = 'tag ' + (['running', 'awaiting-close'].includes(item.state) ? 'run' : ['verifying', 'blocked', 'awaiting-approval'].includes(item.state) ? 'warn' : '');
    tag.textContent = LABEL[item.state] || item.state;
    link.append(t, tag);
    list.append(link);
  }
}

async function load() {
  const response = await fetch('/work-items');
  if (response.status === 401) {
    location.replace('/login?next=' + encodeURIComponent('/tasks'));
    return;
  }
  items = (await response.json()).items || [];
  const projects = [...new Set(items.map(item => item.project).filter(Boolean))].sort();
  const select = $('project');
  for (const project of projects) {
    const option = document.createElement('option');
    option.value = project;
    option.textContent = project;
    select.append(option);
  }
  renderChips();
  render();
}

$('search').addEventListener('input', render);
$('project').addEventListener('change', render);
await load().catch(error => { $('count').textContent = '加载失败：' + error.message; });
