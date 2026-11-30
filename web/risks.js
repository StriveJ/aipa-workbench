const $ = id => document.getElementById(id);

function rel(iso) {
  if (!iso) return '';
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return minutes + ' 鍒嗛挓鍓?;
  if (minutes < 1440) return Math.round(minutes / 60) + ' 灏忔椂鍓?;
  return Math.round(minutes / 1440) + ' 澶╁墠';
}

async function load() {
  const response = await fetch('/risks');
  if (response.status === 401) {
    location.replace('/login?next=' + encodeURIComponent('/risk-sentinel'));
    return;
  }
  const risks = (await response.json()).risks || [];
  $('count').textContent = risks.length ? risks.length + ' 鏉￠闄? : '娌℃湁椋庨櫓';
  const list = $('list');
  list.innerHTML = '';
  if (!risks.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '浜旀潯瑙勫垯閮芥病鍝嶃€傚彲浠ュ畨蹇冨共娲汇€?;
    list.append(empty);
    return;
  }
  for (const risk of risks) {
    const box = document.createElement('div');
    box.className = 'risk ' + risk.severity;
    const badge = document.createElement('span');
    badge.className = 'badge ' + risk.severity;
    badge.textContent = risk.label;
    const body = document.createElement('div');
    body.className = 'body';
    const title = document.createElement('b');
    const link = document.createElement('a');
    link.href = '/task?id=' + risk.work_item_id;
    link.textContent = risk.title;
    title.append(link);
    const detail = document.createElement('span');
    detail.textContent = risk.detail;
    const time = document.createElement('span');
    time.textContent = '鏇存柊浜?' + rel(risk.since);
    body.append(title, detail, time);
    const id = document.createElement('span');
    id.className = 'badge';
    id.textContent = risk.rule;
    box.append(badge, body, id);
    list.append(box);
  }
}

load().catch(error => { $('count').textContent = '鍔犺浇澶辫触锛? + error.message; });

