const $ = id => document.getElementById(id);
const localStamp = iso => iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }) : '';
let remaining = 30 * 60;
let timer = null;

function renderClock() {
  const minutes = String(Math.floor(remaining / 60)).padStart(2, '0');
  const seconds = String(remaining % 60).padStart(2, '0');
  $('clock').textContent = minutes + ':' + seconds;
}

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
  $('start').textContent = '开始';
}

$('start').addEventListener('click', () => {
  if (timer) { stopTimer(); return; }
  $('start').textContent = '暂停';
  timer = setInterval(() => {
    remaining -= 1;
    renderClock();
    if (remaining <= 0) { stopTimer(); $('clock').textContent = '00:00'; }
  }, 1000);
});
$('reset').addEventListener('click', () => { stopTimer(); remaining = 30 * 60; renderClock(); });

async function post(action) {
  const summary = $('summary').value.trim();
  if (!summary) { $('err').textContent = '写一句再提交'; return; }
  $('err').textContent = '';
  const response = await fetch('/debt', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, summary, space: $('space').value }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { $('err').textContent = body.error || response.status; return; }
  $('summary').value = '';
  await load();
}
$('accrue').addEventListener('click', () => post('accrue'));
$('repay').addEventListener('click', () => post('repay'));

async function load() {
  const response = await fetch('/debt');
  if (response.status === 401) {
    location.replace('/login?next=' + encodeURIComponent('/debt-review'));
    return;
  }
  const body = await response.json();
  $('outstanding').textContent = body.outstanding;
  $('accrued').textContent = body.accrued;
  $('repaid').textContent = body.repaid;
  $('count').textContent = body.outstanding ? body.outstanding + ' 笔未还' : '没有未还的债';
  const entries = $('entries');
  entries.innerHTML = '';
  if (!body.entries.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '还没有记录。先写下第一笔没弄懂的事。';
    entries.append(empty);
    return;
  }
  for (const entry of [...body.entries].reverse()) {
    const row = document.createElement('div');
    row.className = 'entry';
    const tag = document.createElement('span');
    tag.className = 'tag ' + (entry.action === 'debt-repaid' ? 'run' : 'warn');
    tag.textContent = entry.action === 'debt-repaid' ? '已还' : '记下';
    const text = document.createElement('div');
    text.textContent = entry.result || '';
    const time = document.createElement('span');
    time.textContent = localStamp(entry.at).slice(0, 16) + ' · ' + (entry.basis || 'work');
    text.append(time);
    row.append(tag, text);
    entries.append(row);
  }
}

renderClock();
await load().catch(error => { $('count').textContent = '加载失败：' + error.message; });
