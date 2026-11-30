const $ = id => document.getElementById(id);

async function load() {
  const response = await fetch('/work-items?state=awaiting-approval');
  if (response.status === 401) {
    location.replace('/login?next=' + encodeURIComponent('/inbox'));
    return;
  }
  const items = (await response.json()).items || [];
  $('count').textContent = items.length ? items.length + ' 件待拍板' : '没有待拍板的事';
  const list = $('list');
  list.innerHTML = '';
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '收件箱是空的。去指挥中心看看今天的活。';
    list.append(empty);
    return;
  }
  for (const item of items) {
    const decision = item.decision || {};
    const card = document.createElement('div');
    card.className = 'item';
    const h = document.createElement('h2');
    h.textContent = item.title;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = [item.project, item.gate, item.space || 'work', '把握 ' + Math.round((decision.confidence || 0) * 100) + '%'].join(' · ');
    const rec = document.createElement('div');
    rec.className = 'rec';
    rec.textContent = decision.recommendation || '（缺少推荐）';
    const counter = document.createElement('div');
    counter.className = 'counter';
    counter.textContent = '反方：' + (decision.counterargument || '（缺少反方）');
    const go = document.createElement('a');
    go.className = 'go';
    go.href = '/decide?id=' + item.id;
    go.textContent = '去拍板';
    const later = document.createElement('a');
    later.className = 'go secondary';
    later.href = '/dash';
    later.textContent = '先放着';
    card.append(h, meta, rec, counter, go, later);
    list.append(card);
  }
}

load().catch(error => { $('count').textContent = '加载失败：' + error.message; });
