const sections = [
  ['블로그', [
    ['tosoha1', '농구천재', 'https://blog.naver.com/tosoha1', '산업·종목·컨콜 그래프 분석'],
    ['mer', '메르', 'https://blog.naver.com/ranto28', '매크로·산업·일상 분석'],
    ['engineerinvestor', '공대인', 'https://blog.naver.com/PostList.naver?blogId=engineerinvestor', '테크 위주'],
    ['trendforce', 'TrendForce', 'https://insights.trendforce.com/'],
    ['semianalysis', 'Semianalysis', 'https://newsletter.semianalysis.com/']
  ]],
  ['유튜브', [
    ['unrealtech', '안될공학', 'https://www.youtube.com/@unrealtech'],
    ['bizcafe', '비즈까페', 'https://www.youtube.com/@B_ZCF'],
    ['ai-frontier-korea', 'AI Frontier Korea (노정석)', 'https://www.youtube.com/channel/UCz-BiVywYdO6iXhjXkw_Kgw'],
    ['arbty', 'ARBTY | 아비트라리', 'https://www.youtube.com/channel/UCewdTkbDLVDfrKFeRE00i5A']
  ]]
];

const $ = id => document.getElementById(id);
const panel = $('weekly-checklist'), notebook = $('schedule-notebook'), client = window.realmClient;
const boxes = new Map();
let userId, state, epoch = 0, timer;
let busy = false, error = '', visible = false;
let recovery = location.hash.includes('type=recovery') || new URLSearchParams(location.search).get('recovery') === '1';

for (const [name, sources] of sections) {
  const title = document.createElement('h3'), list = document.createElement('ul');
  title.textContent = name;
  for (const [id, name, url, description] of sources) {
    const row = document.createElement('li'), label = document.createElement('label'), checkbox = document.createElement('input');
    const source = document.createElement('div'), link = document.createElement('a');
    label.className = 'weekly-check-label';
    checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label', name + ' 확인');
    checkbox.addEventListener('change', () => {
      if (!state || busy || error || !visible) return;
      load({p_week_start:state.week_start,p_source:id,p_checked:checkbox.checked});
    });
    label.append(checkbox); boxes.set(id, checkbox);
    source.className = 'weekly-source';
    link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = name;
    source.append(link);
    if (description) {
      const detail = document.createElement('p'); detail.textContent = description; source.append(detail);
    }
    row.append(label,source); list.append(row);
  }
  $('weekly-checklist-sources').append(title,list);
}

function render() {
  const checked = new Set(state?.checked);
  for (const [id, box] of boxes) {
    box.checked = checked.has(id);
    box.disabled = busy || !state || Boolean(error);
  }
  $('weekly-checklist-count').textContent = state ? `${checked.size} / ${boxes.size}` : '';
  $('weekly-checklist-dates').textContent = state
    ? `이번 주 · ${state.week_start.slice(5).replace('-', '/')}–${state.week_end.slice(5).replace('-', '/')}` : '';
  $('weekly-checklist-status').textContent = error || (busy && !state ? '불러오는 중…' : '');
  $('weekly-checklist-retry').hidden = !error;
  $('weekly-checklist-retry').disabled = busy;
  panel.setAttribute('aria-busy',String(busy));
}

async function load(change) {
  if (!visible || busy) return;
  const token = epoch;
  busy = true; error = '';
  // Disable writes immediately while keeping the clicked check visible.
  for (const box of boxes.values()) box.disabled = true;
  panel.setAttribute('aria-busy','true');
  $('weekly-checklist-retry').disabled = true;
  if (!state) $('weekly-checklist-status').textContent = '불러오는 중…';
  let weekChanged = false;
  try {
    const {data,error:rpcError} = await client.rpc('weekly_research_checklist',change || {});
    if (token !== epoch) return;
    if (rpcError) throw rpcError;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data?.week_start) || !/^\d{4}-\d{2}-\d{2}$/.test(data.week_end)
      || !Array.isArray(data.checked) || data.checked.some(id => !boxes.has(id))) throw new Error('INVALID_STATE');
    const timeLeft = Date.parse(data.ends_at) - Date.parse(data.server_now);
    if (!Number.isFinite(timeLeft) || timeLeft <= 0 || timeLeft > 604800000) throw new Error('INVALID_STATE');
    state = data;
    clearTimeout(timer);
    timer = setTimeout(() => load(),timeLeft + 100);
  } catch (reason) {
    if (token !== epoch) return;
    weekChanged = reason?.message === 'WEEK_CHANGED';
    if (!weekChanged) error = '주간 체크를 저장하거나 불러오지 못했어요.';
  } finally {
    if (token === epoch) {
      busy = false;
      render();
      if (weekChanged) load();
    }
  }
}

function sync(refresh = false) {
  const wasVisible = visible;
  visible = Boolean(userId && !recovery && !document.body.classList.contains('session-checking')
    && document.body.dataset.view === 'calendar' && !notebook.hidden);
  panel.hidden = !visible;
  if (visible && (!wasVisible || refresh)) load();
}

function account(nextId) {
  if (nextId !== userId) {
    epoch++; clearTimeout(timer);
    userId = nextId; state = null; busy = false; visible = false; error = '';
    panel.hidden = true;
    render();
  }
  setTimeout(sync,0);
}

$('weekly-checklist-retry').addEventListener('click',() => load());
$('refresh-records').addEventListener('click',() => sync(true));
window.addEventListener('focus',() => sync(true));
window.addEventListener('online',() => sync(true));
window.addEventListener('pageshow',event => { if (event.persisted) sync(true); });
document.addEventListener('visibilitychange',() => { if (!document.hidden) sync(true); });
new MutationObserver(() => sync()).observe(document.body,{attributes:true,attributeFilter:['class','data-view','data-schedule-mode']});
client.auth.onAuthStateChange((event,session) => {
  if (event === 'PASSWORD_RECOVERY') recovery = true;
  account(session?.user?.id);
});
const initialEpoch = epoch;
client.auth.getSession().then(({data,error}) => {
  if (!error && epoch === initialEpoch) account(data.session?.user?.id);
}).catch(() => {});
render();
