const $ = id => document.getElementById(id);
const localStamp = iso => iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '';

function render(agents) {
  $('count').textContent = agents.length ? agents.length + ' 台 · ' + agents.filter(agent => agent.online).length + ' 在线' : '没有注册的执行器';
  const list = $('list');
  list.innerHTML = '';
  if (!agents.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '还没有执行器连上来。';
    list.append(empty);
    return;
  }
  for (const agent of agents) {
    const card = document.createElement('section');
    card.className = 'agent';
    const top = document.createElement('div');
    top.className = 'top';
    const name = document.createElement('div');
    name.className = 'name';
    const title = document.createElement('b');
    title.textContent = agent.label || agent.id;
    const sub = document.createElement('span');
    sub.textContent = [agent.id, agent.hostname, localStamp(agent.last_seen).slice(0, 16)].filter(Boolean).join(' · ');
    name.append(title, sub);
    const tag = document.createElement('span');
    tag.className = 'tag ' + (agent.online ? 'run' : 'warn');
    tag.textContent = agent.online ? '在线' : '离线';
    top.append(name, tag);
    const meta = document.createElement('div');
    meta.className = 'meta';
    for (const text of [
      '能力 ' + ((agent.capabilities || []).join('/') || '—'),
      '负载 ' + agent.load,
      agent.sandbox ? '沙盘' : '直写',
    ]) {
      const chip = document.createElement('span');
      chip.textContent = text;
      meta.append(chip);
    }
    const task = document.createElement('div');
    task.className = 'task';
    if (agent.current_task) {
      task.textContent = '正在执行：';
      const link = document.createElement('a');
      link.href = '/task?id=' + agent.current_task;
      link.textContent = agent.current_task;
      task.append(link);
    } else {
      task.textContent = agent.online ? '空闲，等待任务' : '离线，最后心跳 ' + localStamp(agent.last_seen).slice(0, 16);
    }
    card.append(top, meta, task);
    list.append(card);
  }
}

async function load() {
  const response = await fetch('/agents');
  if (response.status === 401) {
    location.replace('/login?next=' + encodeURIComponent('/executors'));
    return;
  }
  render((await response.json()).agents || []);
}

await load().catch(error => { $('count').textContent = '加载失败：' + error.message; });
setInterval(() => { load().catch(() => {}); }, 10_000);
