const $ = id => document.getElementById(id);
const app = $('app');

function chip(text, green = false) {
  const el = document.createElement('span');
  el.className = green ? 'chip green' : 'chip';
  el.textContent = text;
  return el;
}

function section(title, className = '') {
  const block = document.createElement('div');
  block.className = 'block ' + className;
  const h = document.createElement('h3');
  h.textContent = title;
  block.append(h);
  return block;
}

function done(title, detail) {
  app.innerHTML = '<div class="done"><b>' + title + '</b><span>' + detail + '</span></div>';
}

async function load() {
  const id = new URLSearchParams(location.search).get('id');
  if (!id) return done('链接不完整', '缺少任务 id');
  let body;
  try {
    const response = await fetch('/work-items/' + id);
    if (response.status === 401) {
      location.replace('/login?next=' + encodeURIComponent(location.pathname + location.search));
      return;
    }
    body = await response.json();
  } catch (error) {
    return done('加载失败', error.message);
  }
  const item = body.item;
  if (!item) return done('任务不存在', id);
  const decision = item.decision;
  if (!decision) return done('这张卡没有决策信息', '请回到工作台查看任务 ' + item.id);

  app.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'card';

  const top = document.createElement('div');
  top.className = 'top';
  const logo = document.createElement('div');
  logo.className = 'logo';
  logo.textContent = 'A';
  const brand = document.createElement('b');
  brand.textContent = 'AIPA 工作台';
  const state = document.createElement('span');
  state.textContent = item.state;
  top.append(logo, brand, state);

  const h1 = document.createElement('h1');
  h1.textContent = '待你拍板：' + item.title;

  const chips = document.createElement('div');
  chips.className = 'chips';
  chips.append(chip(item.project, true), chip(item.gate), chip(item.space || 'work'), chip('把握 ' + Math.round(decision.confidence * 100) + '%'));

  const rec = document.createElement('div');
  rec.className = 'rec';
  rec.innerHTML = '<h3>推荐</h3>';
  const recText = document.createElement('p');
  recText.textContent = decision.recommendation;
  const meter = document.createElement('div');
  meter.className = 'meter';
  meter.innerHTML = '<span>把握 ' + Math.round(decision.confidence * 100) + '%</span><div class="bar"><i style="width:' + Math.round(decision.confidence * 100) + '%"></i></div><span>代价：' + decision.cost_of_wrong + '</span>';
  rec.append(recText, meter);

  const counter = section('反方观点', 'counter');
  const counterText = document.createElement('p');
  counterText.textContent = decision.counterargument;
  counter.append(counterText);

  const ruled = section('已排除');
  const list = document.createElement('ul');
  for (const entry of decision.ruled_out || []) {
    const li = document.createElement('li');
    li.innerHTML = '<b>' + entry.option + '</b>：' + entry.reason;
    list.append(li);
  }
  ruled.append(list);

  const trigger = section('什么会改变结论');
  const triggerText = document.createElement('div');
  triggerText.className = 'trigger';
  triggerText.textContent = decision.what_would_change;
  trigger.append(triggerText);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const reject = document.createElement('button');
  reject.className = 'reject';
  reject.textContent = '取消任务';
  const later = document.createElement('button');
  later.textContent = '暂缓';
  const accept = document.createElement('button');
  accept.className = 'accept';
  accept.textContent = '接受，继续';

  accept.addEventListener('click', async () => {
    accept.disabled = true;
    const res = await fetch('/work-items/' + item.id + '/approve', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role: 'user', resume_to: 'running' }),
    });
    const data = await res.json();
    if (!res.ok) { accept.disabled = false; alert(data.error || '失败'); return; }
    done('已接受', '任务继续执行 · ' + item.id);
  });
  reject.addEventListener('click', async () => {
    if (!confirm('确定取消这个任务？')) return;
    const res = await fetch('/work-items/' + item.id + '/cancel', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role: 'user' }),
    });
    const data = await res.json();
    if (!res.ok) { alert(data.error || '失败'); return; }
    done('已取消', item.id);
  });
  later.addEventListener('click', () => done('已暂缓', '这张卡留在收件箱，想好再来'));

  actions.append(reject, later, accept);
  card.append(top, h1, chips, rec, counter, ruled, trigger);
  app.append(card, actions);
}

load();
