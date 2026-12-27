const client = window.realmClient;
let userId = null, epoch = 0, loading = false, lastRead = -Infinity, timer = 0;
const chart = document.getElementById('level-history');
const plot = document.getElementById('level-plot');
const slider = document.getElementById('level-day');
const line = document.getElementById('level-line');
const readout = document.getElementById('level-readout');
const xAxis = document.getElementById('level-x');
const yAxis = document.getElementById('level-y');
let joined = '', today = '', rewards = [], start = '', span = 0;

function shift(day, amount) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0,10);
}
function clearHistory() {
  today = ''; rewards = []; start = ''; span = 0;
  chart.hidden = true;
  xAxis.replaceChildren(); yAxis.replaceChildren();
  line.removeAttribute('d');
  slider.removeAttribute('aria-valuetext');
  slider.max = '0';
  readout.replaceChildren();
}
const offset = day => (Date.parse(day) - Date.parse(start)) / 86400000;
const x = index => span ? index / span : 0;
const y = count => 1 - count / Math.max(1,rewards.length);

function highlight(index) {
  const day = shift(start,index);
  const count = rewards.filter(date => date <= day).length;
  const gained = count > 0 && rewards[count-1] === day;
  slider.value = String(index);
  slider.setAttribute('aria-valuetext',day + ', 레벨 ' + (1+count) + (gained ? ', 1 상승' : ''));
  plot.style.setProperty('--day',x(index)*100+'%');
  plot.style.setProperty('--height',y(count)*100+'%');
  const value = document.createElement('strong');
  value.textContent = 'LV. ' + (1 + count);
  readout.replaceChildren(day.replaceAll('-', '.'),value);
  if (gained) {
    const gain = document.createElement('span');
    gain.textContent = '+1';
    readout.append(gain);
  }
}

function drawAxes() {
  if (!today || !plot.clientWidth) return;
  xAxis.replaceChildren(); yAxis.replaceChildren();
  const intervals = Math.min(span,Math.max(1,Math.floor(plot.clientWidth / (span >= 365 ? 92 : 68))));
  for (let i=0;i<=intervals;i++) {
    const index = intervals ? Math.round(span*i/intervals) : 0;
    const label = document.createElement('span');
    label.style.left = x(index)*100+'%';
    const day = shift(start,index);
    label.textContent = (span >= 365 ? day.slice(2) : day.slice(5)).replaceAll('-', '.');
    xAxis.append(label);
  }
  const ticks = Math.min(rewards.length, Math.max(1,Math.floor(plot.clientHeight/20)));
  for (let i=0;i<=ticks;i++) {
    const count = ticks ? Math.round(rewards.length*i/ticks) : 0;
    const label = document.createElement('span');
    label.style.top = y(count)*100+'%';
    label.textContent = String(count+1);
    yAxis.append(label);
  }
}
function showHistory() {
  start = joined && joined <= today ? joined : today;
  if (rewards.length && start >= rewards[0]) start = shift(rewards[0],-1);
  span = offset(today);
  slider.max = String(span);
  // Horizontal segments retain the real time between successive KST midnights.
  const path = ['M0 100'];
  rewards.forEach((day,i) => path.push('H'+x(offset(day))*1000+'V'+y(i+1)*100));
  if (span) path.push('H1000');
  line.setAttribute('d',path.join(' '));
  chart.hidden = false;
  drawAxes();
  highlight(span);
}
if (slider) {
  slider.addEventListener('keydown',event=>event.stopPropagation());
  slider.addEventListener('pointerup',()=>slider.blur());
  slider.addEventListener('input',()=>highlight(Number(slider.value)));
  slider.addEventListener('pointermove',event=>{
    if (event.pointerType !== 'mouse' || event.buttons || !today) return;
    const rect = plot.getBoundingClientRect();
    const index = Math.round(span*Math.min(1,Math.max(0,(event.clientX-rect.left)/rect.width)));
    if (index !== Number(slider.value)) highlight(index);
  });
  slider.addEventListener('pointerleave',event=>{if(event.pointerType==='mouse' && today)highlight(span);});
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(drawAxes).observe(plot);
  else window.addEventListener('resize',drawAxes);
}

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
  today = data.day; rewards = dates;
  showHistory();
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
function account(user) {
  const next = user?.id || null;
  if (userId !== next) {
    epoch++; clearTimeout(timer); loading = false; lastRead = -Infinity;
    joined = Number.isFinite(Date.parse(user?.created_at))
      ? new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date(user.created_at)) : '';
    userId = next; paint(next ? '…' : 1);
    if (chart) clearHistory();
  }
  if (userId) setTimeout(refresh,0);
}
client.auth.onAuthStateChange((event,session) => account(session?.user));
const initialEpoch = epoch;
client.auth.getSession().then(({data,error}) => {
  if (!error && epoch === initialEpoch) account(data.session?.user);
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
