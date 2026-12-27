const client = window.realmClient;
let userId = null, epoch = 0, loading = false, lastRead = -Infinity, timer = 0;
const chart = document.getElementById('level-history');
const previous = document.getElementById('level-previous');
const next = document.getElementById('level-next');
const days = document.getElementById('level-days');
const line = document.getElementById('level-line');
const readout = document.getElementById('level-readout');
let today = '', rewards = [], page = 0;

function shift(day, amount) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0,10);
}
function clearHistory() {
  today = ''; rewards = []; page = 0;
  chart.hidden = true;
  days.replaceChildren();
  line.removeAttribute('points');
  readout.replaceChildren();
}
function showWeek() {
  const end = shift(today, -7 * page);
  const start = shift(end, -6);
  previous.disabled = !rewards.length || rewards[0] >= start;
  next.disabled = page === 0;
  const points = [];
  let count = rewards.filter(day => day < start).length;
  for (let i=0;i<7;i++) {
    const day = shift(start,i);
    const gained = rewards[count] === day;
    if (gained) count++;
    points.push({day,level:1+count,gained});
  }
  const range = points[6].level - points[0].level;
  const heights = points.map(point => range ? 28 - 20 * (point.level - points[0].level) / range : 18);
  line.setAttribute('points',heights.map((y,i) => (50 + i * 100) + ',' + y).join(' '));
  function highlight(index) {
    const point = points[index];
    const value = document.createElement('strong');
    value.textContent = 'LV. ' + point.level;
    readout.replaceChildren(point.day.slice(5).replace('-', '.'), value);
    if (point.gained) {
      const increase = document.createElement('span');
      increase.textContent = '+1';
      readout.append(increase);
    }
    [...days.children].forEach((button,i) => button.setAttribute('aria-pressed',String(index === i)));
  }
  days.replaceChildren(...points.map(({day,level,gained},i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = day.slice(-2);
    button.classList.toggle('gained',gained);
    button.style.setProperty('--point',heights[i] / 36);
    button.title = day + ' · LV. ' + level + (gained ? ' (+1)' : '');
    button.setAttribute('aria-label',button.title);
    if (day === today) button.setAttribute('aria-current','date');
    for (const event of ['click','mouseenter','focus']) button.addEventListener(event,()=>highlight(i));
    return button;
  }));
  highlight(6);
  chart.hidden = false;
}
previous?.addEventListener('click',()=>{page++;showWeek();});
next?.addEventListener('click',()=>{page--;showWeek();});

async function loadHistory(data,token) {
  if (!chart || document.body.dataset.stage !== 'map') return;
  if (today === data.day && rewards.length === data.level - 1) return;
  const dates = [];
  // The reward belongs to the task day, but the level takes effect at the next KST midnight.
  while (dates.length < data.level - 1) {
    const result = await client.from('daily_rewards').select('day').eq('user_id',userId)
      .not('settled_at','is',null).lt('day',data.day).order('day').range(dates.length,dates.length+499);
    if (token !== epoch) return;
    if (result.error || !result.data?.length) throw new Error('HISTORY_UNAVAILABLE');
    for (const row of result.data) dates.push(shift(row.day,1));
  }
  if (dates.length !== data.level - 1) throw new Error('HISTORY_CHANGED');
  today = data.day; rewards = dates; page = 0;
  showWeek();
}
function paint(value) {
  document.querySelectorAll('[data-player-level]').forEach(node => { node.textContent = 'LV. ' + value; });
}
async function refresh() {
  if (!userId || loading || document.hidden) return;
  const token = epoch; loading = true;
  try {
    const {data,error} = await client.rpc('daily_plan_state');
    if (token !== epoch) return;
    if (error) throw error;
    if (data?.reward_policy !== 'kst_midnight') throw new Error('POLICY_PENDING');
    if (!Number.isSafeInteger(data?.level) || data.level < 1) throw new Error('INVALID_LEVEL');
    paint(data.level); lastRead = performance.now();
    const remaining = Date.parse(data.ends_at) - Date.parse(data.server_now);
    clearTimeout(timer);
    if (Number.isFinite(remaining)) timer = setTimeout(refresh,Math.max(1000,remaining+150));
    try { await loadHistory(data,token); }
    catch { if (token === epoch && chart) clearHistory(); }
  } catch {} finally { if (token === epoch) loading = false; }
}
function account(next) {
  if (userId !== next) {
    epoch++; clearTimeout(timer); loading = false; lastRead = -Infinity;
    userId = next; paint(next ? '…' : 1);
    if (chart) clearHistory();
  }
  if (userId) setTimeout(refresh,0);
}
client.auth.onAuthStateChange((event,session) => account(session?.user?.id || null));
const initialEpoch = epoch;
client.auth.getSession().then(({data,error}) => {
  if (!error && epoch === initialEpoch) account(data.session?.user?.id || null);
}).catch(() => {});
const onReturn = () => { if (performance.now()-lastRead>1000) refresh(); };
window.addEventListener('realm-view',event=>{
  if (event.detail === 'map' && !today) refresh();
  else onReturn();
});
window.addEventListener('focus',onReturn);
window.addEventListener('online',onReturn);
window.addEventListener('pageshow',event => { if (event.persisted) refresh(); });
document.addEventListener('visibilitychange',onReturn);
