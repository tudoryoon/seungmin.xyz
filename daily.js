import { validProfile } from './profile.js?v=20260924-2';
import { validAvatar } from './avatar.js?v=20260924-2';
import { createDailyHistory } from './daily-history.js?v=20261202-1';

const client = window.realmClient;
const panel = document.getElementById('daily-panel');
panel.innerHTML = `
  <header class="daily-heading">
    <div><p id="daily-date"></p><h2 id="daily-title" tabindex="-1">오늘 할 일</h2></div>
    <div id="daily-view-actions" hidden><button type="button" id="daily-edit" class="daily-icon" title="할 일 수정" aria-label="할 일 수정"><i data-lucide="pencil"></i></button></div>
  </header>
  <div class="daily-summary"><span id="daily-progress">0 / 0</span><span data-player-level>LV. …</span></div>
  <progress id="daily-meter" max="1" value="0" aria-label="오늘 완료한 할 일"></progress>
  <div id="daily-groups">
    <h3 id="daily-remaining-title" class="daily-group-title">남은 할 일</h3>
    <div id="daily-list">
      <section class="daily-period" aria-labelledby="daily-am-title"><h4 id="daily-am-title">오전</h4><ul id="daily-am-list" class="daily-list"></ul><p id="daily-am-empty" class="daily-empty"></p></section>
      <section class="daily-period" aria-labelledby="daily-pm-title"><h4 id="daily-pm-title">오후</h4><ul id="daily-pm-list" class="daily-list"></ul><p id="daily-pm-empty" class="daily-empty"></p></section>
      <p class="daily-period-help">KST 정오 12시부터 오전의 미완료 할 일은 오후로 이동합니다.</p>
    </div>
    <section id="daily-carried" class="daily-period" aria-labelledby="daily-carried-title" hidden>
      <h4 id="daily-carried-title">이월된 할 일</h4>
      <ul id="daily-carried-list" class="daily-list"></ul>
    </section>
    <p id="daily-empty" class="daily-empty" hidden>오늘 할 일을 모두 마쳤어요.</p>
    <details id="daily-completed" open hidden><summary id="daily-completed-title">완료한 일 · 0개</summary>
      <ul id="daily-completed-list" class="daily-list" aria-labelledby="daily-completed-title"></ul>
    </details>
  </div>
  <form id="daily-form">
    <div class="daily-edit-tools">
      <button type="button" id="daily-add" class="daily-icon" title="할 일 추가" aria-label="할 일 추가"><i data-lucide="plus"></i></button>
      <span id="daily-limit"></span>
      <div class="daily-actions">
        <button type="button" id="daily-cancel">취소</button>
        <button type="submit" id="daily-save" class="daily-primary">저장</button>
      </div>
    </div>
    <div id="daily-inputs"></div>
  </form>
  <p id="daily-status" class="daily-status" role="status" aria-live="polite"></p>
  <div class="daily-error-row"><p id="daily-error" role="alert"></p><button type="button" id="daily-retry" class="daily-icon" title="다시 불러오기" aria-label="다시 불러오기" hidden><i data-lucide="refresh-cw"></i></button></div>`;
const $ = id => document.getElementById(id);
let user = null, epoch = 0, state = null, busy = false, loading = false, editing = false, dirty = false;
let draft = [], failure = '', notice = '', blocked = false, deadline = 0, timer = 0, lastRead = 0;
let noteDraft = null;
let logoutSnapshot = [];
let noonTimer = 0, serverClock = 0, clockReadAt = 0;
const now = () => serverClock ? serverClock + Math.max(0,Date.now()-clockReadAt) : Date.now();
const noon = () => Date.parse((state?.day || new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now())))+'T12:00:00+09:00');
const currentPeriod = () => now() >= noon() ? 'pm' : 'am';
const taskPeriod = task => !task.completed && currentPeriod()==='pm' ? 'pm' : task.period || 'am';
const visibleTasks = () => [...(state?.tasks || []), ...(state?.carried_tasks || [])];
const taskListOrder = task => task.day ? 2 : taskPeriod(task) === 'am' ? 0 : 1;
const taskKey = task => task.day ? `${task.day}/${task.id}` : task.id;
const taskCheckbox = key => [...panel.querySelectorAll('[data-task-check]')].find(node => node.dataset.taskCheck === key);
function updatePeriod() {
  clearTimeout(noonTimer);noonTimer=0;
  if (!state) return;
  const remaining = noon()-now();
  if (remaining>0) {noonTimer=setTimeout(updatePeriod,remaining+20);return;}
  if (busy || loading) {noonTimer=setTimeout(updatePeriod,100);return;}
  // Never rebuild an editor at noon: unsaved text and the cursor must survive.
  if (!editing && !noteDraft && active) {
    const scroll=[];
    for(let node=panel;node;node=node.parentElement)scroll.push([node,node.scrollTop]);
    const focused=document.activeElement?.dataset.taskCheck;
    render();
    if(focused)taskCheckbox(focused)?.focus({preventScroll:true});
    scroll.forEach(([node,top])=>{node.scrollTop=top;});
  }
}
let recovery = location.hash.includes('type=recovery') || new URLSearchParams(location.search).get('recovery') === '1';
let active = false;
const eligible = () => !!user && !recovery && validProfile(user.user_metadata?.realm_profile) && validAvatar(user.user_metadata?.realm_avatar)
  && !document.body.classList.contains('session-checking') && document.body.dataset.view === 'calendar';
const historyView = createDailyHistory({panel,client,getUser:() => user,getState:() => state,isActive:() => active && eligible()});
function icons() { window.lucide?.createIcons(); }
function unlockLogout() { logoutSnapshot.forEach(([node,disabled]) => { node.disabled = disabled; }); logoutSnapshot = []; }
function level(value) { document.querySelectorAll('[data-player-level]').forEach(node => { node.textContent = 'LV. ' + value; }); }
function errorText(error) {
  const message = error?.message || '';
  if (message === 'POLICY_PENDING') return '자정 정산 설정을 아직 적용하지 못했습니다.';
  if (message === 'PERIOD_POLICY_PENDING') return '오전·오후 저장 설정이 아직 준비되지 않았습니다. 잠시 후 다시 불러와 주세요.';
  if (message === 'INVALID_PERIOD') return '오전 또는 오후를 선택해 주세요.';
  if (/DAY_CHANGED/.test(message)) return '날짜가 바뀌었습니다. 오늘 목록을 다시 불러와 주세요.';
  if (/PLAN_CHANGED|ALREADY_COMPLETED/.test(message)) return '다른 화면에서 목록이 변경되었습니다. 다시 불러와 주세요.';
  if (/INVALID_TASKS/.test(message)) return '할 일은 최대 20개, 각 160자 이내로 적어 주세요.';
  if (/INVALID_NOTE/.test(message)) return '메모는 2,000자 이내로 적어 주세요. 비워 두어도 됩니다.';
  if (/TASKS_REMAIN/.test(message)) return '아직 완료하지 않은 할 일이 있습니다.';
  if (error?.code === 'PGRST202' || /does not exist/.test(message)) return '오늘 할 일 저장소가 아직 준비되지 않았습니다.';
  return '저장 상태를 확인하지 못했습니다. 연결을 확인하고 다시 불러와 주세요.';
}
function controls() {
  const locked = busy || loading;
  panel.setAttribute('aria-busy', String(locked));
  $('daily-live').querySelectorAll('button,input,textarea,select').forEach(node => { node.disabled = locked; });
  $('daily-add').disabled = locked || draft.length >= 20;
  $('daily-save').disabled = locked || blocked || !state;
  $('daily-edit').disabled = locked || blocked || !state;
  panel.querySelectorAll('[data-task-check]').forEach(node => { node.disabled = locked || blocked; });
  panel.querySelectorAll('[data-task-note]').forEach(node => { node.disabled = locked || blocked; });
  panel.querySelectorAll('[data-save-task-note]').forEach(node => { node.disabled = locked || blocked; });
  $('daily-status').textContent = busy ? '저장 중…' : loading ? '불러오는 중…' : notice;
  $('daily-error').textContent = failure;
  $('daily-retry').hidden = !failure;
}
const noteChanged = () => noteDraft && noteDraft.value !== noteDraft.original;
function closeNote() {
  if (noteChanged() && !confirm('작성 중인 메모를 버릴까요?')) return false;
  noteDraft = null;
  return true;
}
function focusNoteButton(id) {
  [...panel.querySelectorAll('[data-task-note]')].find(button => button.dataset.taskNote === id)?.focus({preventScroll:true});
}
function appendNoteControl(row, task) {
  if (noteDraft?.id !== task.id || editing) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'daily-note-button';
    button.dataset.taskNote = task.id; button.textContent = task.note ? '메모 수정' : '+ 메모 추가';
    button.setAttribute('aria-label', `${task.title} 메모 ${task.note ? '수정' : '추가'}`);
    button.addEventListener('click', () => {
      if (!closeNote()) return;
      noteDraft = {id:task.id,original:task.note || '',value:task.note || ''};
      render();
      panel.querySelector('.daily-inline-note textarea')?.focus();
    });
    row.append(button);
    return;
  }

  const form = document.createElement('form'), input = document.createElement('textarea');
  const actions = document.createElement('div'), save = document.createElement('button'), cancel = document.createElement('button');
  form.className = 'daily-inline-note';
  input.rows = 2; input.maxLength = 2000; input.value = noteDraft.value;
  input.placeholder = '이 할 일에 메모 남기기';
  input.setAttribute('aria-label', `${task.title} 메모`);
  input.addEventListener('input', () => { noteDraft.value = input.value; });
  save.type = 'submit'; save.className = 'daily-primary'; save.textContent = '저장'; save.dataset.saveTaskNote = '';
  cancel.type = 'button'; cancel.textContent = '취소';
  cancel.addEventListener('click', () => { noteDraft = null; render(); focusNoteButton(task.id); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const note = noteDraft.value.trim();
    if (note.length > 2000) { failure = errorText({message:'INVALID_NOTE'}); controls(); return; }
    // Omitted fields retain their stored values in the existing save RPC.
    const tasks = state.tasks.map(({id,title}) => id === task.id ? {id,title,note} : {id,title});
    mutate('save', {p_tasks:tasks}, task.id, {saveNote:true});
  });
  actions.append(save,cancel); form.append(input,actions); row.append(form);
}
function render() {
  const tasks = visibleTasks(), count = tasks.filter(task => task.completed).length;
  $('daily-date').textContent = state ? new Intl.DateTimeFormat('ko-KR', {timeZone:'Asia/Seoul',month:'long',day:'numeric',weekday:'short'}).format(new Date(state.day + 'T00:00:00+09:00')) : '';
  $('daily-progress').textContent = `${count} / ${tasks.length}`;
  $('daily-meter').max = Math.max(1,tasks.length); $('daily-meter').value = count;
  $('daily-form').hidden = !editing || !state;
  $('daily-list').hidden = editing;
  $('daily-groups').hidden = editing;
  $('daily-remaining-title').textContent = `남은 할 일 · ${tasks.length-count}개`;
  $('daily-empty').hidden = !tasks.length || count !== tasks.length;
  $('daily-completed').hidden = !count;
  $('daily-completed-title').textContent = `완료한 일 · ${count}개`;
  $('daily-view-actions').hidden = editing || !state;
  $('daily-cancel').hidden = !tasks.length;
  $('daily-limit').textContent = `${draft.length} / 20`;
  const remaining = {am:[],pm:[]}, carried = [], completed = [];
  tasks.forEach(task => {
    const li = document.createElement('li'), label = document.createElement('label'), input = document.createElement('input'), text = document.createElement('span');
    input.type = 'checkbox'; input.checked = task.completed; input.dataset.taskCheck = taskKey(task);
    text.textContent = task.title; li.dataset.completed = String(task.completed);
    input.addEventListener('change', () => {
      li.dataset.completed = String(input.checked);
      const values = {p_task_id:task.id,p_completed:input.checked};
      if (task.day) Object.assign(values, {p_task_day:task.day,p_updated_at:task.updated_at});
      mutate('check', values, taskKey(task));
    });
    label.append(input,text); li.append(label);
    if (task.note && (task.day || noteDraft?.id !== task.id)) {
      const note = document.createElement('p'); note.className = 'daily-task-note'; note.textContent = task.note; li.append(note);
    }
    if (task.day) {
      const origin = document.createElement('time'); origin.className = 'daily-period-badge';
      origin.dateTime = task.day;
      origin.textContent = `${task.day.replaceAll('-', '.')} 할 일`;
      li.append(origin);
      (task.completed ? completed : carried).push(li);
      return;
    }
    const period = taskPeriod(task);li.dataset.period = period;
    if(task.completed){const badge=document.createElement('small');badge.className='daily-period-badge';badge.textContent=period==='am'?'오전':'오후';li.append(badge);}
    appendNoteControl(li, task);
    (task.completed ? completed : remaining[period]).push(li);
  });
  $('daily-carried').hidden = !carried.length;
  $('daily-carried-title').textContent = `이월된 할 일 · ${carried.length}개`;
  $('daily-carried-list').replaceChildren(...carried);
  for(const period of ['am','pm']) {
    $('daily-'+period+'-list').replaceChildren(...remaining[period]);
    $('daily-'+period+'-title').textContent=`${period==='am'?'오전':'오후'} · ${remaining[period].length}개`;
    $('daily-'+period+'-empty').hidden=remaining[period].length>0;
    $('daily-'+period+'-empty').textContent=period==='am'&&currentPeriod()==='pm'?'오전 시간이 지났어요.':'남은 할 일이 없어요.';
  }
  $('daily-completed-list').replaceChildren(...completed);
  $('daily-inputs').replaceChildren(...draft.map((task,index) => {
    const row = document.createElement('div'), input = document.createElement('input'), remove = document.createElement('button');
    row.className = 'daily-input-row'; input.type = 'text'; input.maxLength = 160; input.value = task.title;
    input.setAttribute('aria-label', `할 일 ${index+1}`); input.placeholder = `할 일 ${index+1}`; input.dataset.draftId = task.id;
    input.addEventListener('input', () => { task.title = input.value; dirty = true; });
    remove.type = 'button'; remove.className = 'daily-icon'; remove.title = '할 일 삭제'; remove.setAttribute('aria-label',`할 일 ${index+1} 삭제`);
    remove.innerHTML = '<i data-lucide="minus"></i>';
    remove.addEventListener('click', () => {
      draft.splice(index,1);
      dirty = true; render();
      ($('daily-inputs').querySelectorAll('input')[Math.min(index,draft.length-1)] || $('daily-add')).focus();
    });
    const noteLabel = document.createElement('label'), note = document.createElement('textarea');
    noteLabel.className = 'daily-note-field'; noteLabel.append(document.createTextNode('메모 · 선택'));
    note.rows = 2; note.maxLength = 2000; note.value = task.note || ''; note.dataset.noteId = task.id;
    note.setAttribute('aria-label', `할 일 ${index+1} 메모 (선택)`); note.placeholder = '어떤 일을 했는지 짧게 남겨 보세요';
    note.addEventListener('input', () => { task.note = note.value; dirty = true; });
    const periodLabel=document.createElement('label'),period=document.createElement('select');
    periodLabel.className='daily-period-field';periodLabel.append(document.createTextNode('시간대'));
    period.innerHTML='<option value="am">오전</option><option value="pm">오후</option>';
    period.value=task.period;period.setAttribute('aria-label',`할 일 ${index+1} 시간대`);
    period.addEventListener('change',()=>{task.period=period.value;dirty=true;});
    periodLabel.append(period);
    noteLabel.append(note); row.append(input,remove,periodLabel,noteLabel); return row;
  }));
  if (state) level(state.level);
  controls(); icons();
  historyView.render();
}
function startEdit() {
  editing = true; dirty = false;
  draft = state.tasks.map(task => ({id:task.id,title:task.title,note:task.note || '',period:taskPeriod(task)}));
  if (!draft.length && state.revision === 0) draft.push({id:crypto.randomUUID(),title:'',period:currentPeriod()});
}
function accept(next, {savedNote = false} = {}) {
  if (next?.reward_policy !== 'kst_midnight') throw new Error('POLICY_PENDING');
  if (next?.period_policy !== 'kst_noon') throw new Error('PERIOD_POLICY_PENDING');
  if (!next || !Array.isArray(next.tasks) || !Number.isSafeInteger(next.level) || next.level < 1
    || !Number.isSafeInteger(next.revision) || typeof next.awarded !== 'boolean'
    || !/^\d{4}-\d{2}-\d{2}$/.test(next.day) || !Number.isFinite(Date.parse(next.server_now)) || !Number.isFinite(Date.parse(next.ends_at))
    || next.tasks.some(task => typeof task.id !== 'string' || typeof task.title !== 'string' || typeof task.completed !== 'boolean'
      || (task.note != null && typeof task.note !== 'string')
      || (task.period != null && !['am','pm'].includes(task.period)))) throw new Error('INVALID_STATE');
  if (next.carried_tasks !== undefined && (!Array.isArray(next.carried_tasks) || next.carried_tasks.some(task =>
    typeof task.id !== 'string' || typeof task.title !== 'string' || typeof task.completed !== 'boolean'
    || !/^\d{4}-\d{2}-\d{2}$/.test(task.day) || task.day >= next.day
    || !Number.isFinite(Date.parse(task.updated_at)) || typeof task.note !== 'string'))) throw new Error('INVALID_STATE');
  const previousDay = state?.day;
  if (savedNote || (noteDraft && (previousDay !== next.day || !next.tasks.some(task => task.id === noteDraft.id)))) noteDraft = null;
  const increased = state && next.level > state.level;
  const previousLevel = state?.level;
  state = next; dirty = false; blocked = false; failure = '';
  serverClock=Date.parse(next.server_now);clockReadAt=Date.now();
  notice = increased ? `LV. ${state.level} · 레벨 +${next.level - previousLevel}` : '';
  editing = !visibleTasks().length;
  if (editing) startEdit(); else draft = [];
  deadline = performance.now() + Math.max(0, Date.parse(state.ends_at) - Date.parse(state.server_now));
  clearTimeout(timer); timer = setTimeout(() => refresh(), Math.max(1000,deadline-performance.now()+150));
  render();
  clearTimeout(noonTimer);noonTimer=0;
  if(noon()>now())noonTimer=setTimeout(updatePeriod,noon()-now()+20);
  panel.classList.toggle('daily-awarded', !!increased);
  const calendar = window.journalCalendar;
  if (previousDay && previousDay !== state.day && calendar?.range().selected === previousDay) {
    calendar.selectDate(state.day);
  }
  historyView.sync(true);
}
function evaluate() {
  const entered = !active && eligible();
  active = eligible(); panel.hidden = !active;
  if (active) historyView.sync();
  if (active && (entered || (!state && !loading && !failure))) refresh();
}
async function refresh(force = false) {
  if (!eligible() || loading || busy) return;
  if ((dirty || noteDraft) && !force) {
    if (deadline && performance.now() >= deadline) { failure = errorText({message:'DAY_CHANGED'}); blocked = true; controls(); }
    return;
  }
  const token = epoch; loading = true; controls();
  try {
    const {data,error} = await client.rpc('daily_plan_state');
    if (token !== epoch) return;
    if (error) throw error;
    accept(data); lastRead = performance.now();
  } catch (error) {
    if (token !== epoch) return;
    failure = errorText(error); blocked = true; render();
  } finally { if (token === epoch) { loading = false; controls(); evaluate(); } }
}
async function mutate(action, values = {}, focusId, {saveNote = false} = {}) {
  if (!eligible() || !state || busy || loading || blocked) return;
  const token = epoch, started = performance.now(); busy = true; failure = ''; notice = ''; controls();
  let scrollPositions = [], windowPosition = null, nextFocus = null;
  logoutSnapshot = [$('logout'),$('sign-out')].filter(Boolean).map(node => [node,node.disabled]);
  logoutSnapshot.forEach(([node]) => { node.disabled = true; });
  try {
    const {data,error} = values.p_task_day
      ? await client.rpc('daily_check_carried_task', {p_day:state.day,...values})
      : await client.rpc('daily_plan_update', {p_day:state.day,p_revision:state.revision,p_action:action,...values});
    if (token !== epoch) return;
    if (error) throw error;
    if (action === 'check') {
      // Keep the checked row in place briefly, with controls locked against stray taps.
      await new Promise(resolve => setTimeout(resolve, Math.max(0,350-(performance.now()-started))));
      if (token !== epoch) return;
      if (values.p_completed) {
        const visible = visibleTasks().filter(task => !task.completed)
          .sort((a,b) => taskListOrder(a) - taskListOrder(b));
        const index = visible.findIndex(task => taskKey(task) === focusId);
        const ordered = [...visible.slice(index+1),...visible.slice(0,index)];
        nextFocus = ordered.length ? taskKey(ordered[0]) : 'completed-summary';
      }
    }
    if (saveNote || action === 'check') {
      for (let node = panel; node; node = node.parentElement) scrollPositions.push([node,node.scrollLeft,node.scrollTop]);
      windowPosition = [window.scrollX,window.scrollY];
    }
    accept(data, {savedNote:saveNote});
  } catch (error) {
    if (token !== epoch) return;
    failure = errorText(error);
    // A failed response may still have committed. Reload before any subsequent write.
    blocked = true; render();
  } finally {
    if (token === epoch) {
      unlockLogout();
      busy = false; controls();
      if (eligible() && focusId) {
        const target = nextFocus === 'completed-summary' ? $('daily-completed-title')
          : taskCheckbox(nextFocus || focusId);
        if (saveNote) {
          if (!noteDraft) focusNoteButton(focusId);
        } else target?.focus({preventScroll:true});
        for (const [node,left,top] of scrollPositions) { node.scrollLeft = left; node.scrollTop = top; }
        if (windowPosition) window.scrollTo({left:windowPosition[0],top:windowPosition[1],behavior:'instant'});
      }
    }
  }
}
$('daily-cancel').addEventListener('click',() => { if (dirty && !confirm('작성 중인 변경 내용을 버릴까요?')) return; editing = false; dirty = false; draft = []; render(); });
$('daily-add').addEventListener('click',() => {
  if (draft.length >= 20) return;
  draft.unshift({id:crypto.randomUUID(),title:'',period:currentPeriod()});
  dirty = true;
  render();
  $('daily-inputs').querySelector('input').focus();
});
$('daily-edit').addEventListener('click',() => { if (!closeNote()) return; startEdit(); render(); ($('daily-inputs').querySelector('input') || $('daily-add')).focus(); });
$('daily-form').addEventListener('submit',event => {
  event.preventDefault();
  const tasks = draft.map(task => ({id:task.id,title:task.title.trim(),note:(task.note || '').trim(),period:task.period})).filter(task => task.title);
  if (tasks.length > 20 || tasks.some(task => task.title.length > 160)) { failure = errorText({message:'INVALID_TASKS'}); controls(); return; }
  if (tasks.some(task => task.note.length > 2000)) { failure = errorText({message:'INVALID_NOTE'}); controls(); return; }
  mutate('save',{p_tasks:tasks});
});
$('daily-retry').addEventListener('click',() => { if (dirty && !confirm('작성 중인 변경 내용을 버리고 다시 불러올까요?')) return; if (closeNote()) refresh(true); });
window.addEventListener('beforeunload',event => { if (dirty || noteChanged() || busy) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('journal-view',evaluate);
$('refresh-records').addEventListener('click',() => refresh());
new MutationObserver(() => evaluate()).observe(document.body,{attributes:true,attributeFilter:['data-view','class']});
const onReturn = () => { if (!document.hidden) {updatePeriod();if(performance.now()-lastRead>1000 || performance.now()>=deadline)refresh();} };
window.addEventListener('focus',onReturn); window.addEventListener('online',onReturn); document.addEventListener('visibilitychange',onReturn);
window.addEventListener('pageshow',event => {
  if (!event.persisted) return;
  evaluate(); refresh();
});
function account(next) {
  if (user?.id !== next?.id) {
    unlockLogout();
    epoch++; clearTimeout(timer); clearTimeout(noonTimer);serverClock=0;clockReadAt=0;state = null; busy = false; loading = false; editing = false; dirty = false;
    draft = []; noteDraft = null; notice = ''; failure = ''; blocked = false; deadline = 0;
    $('daily-completed').open = true;
    active = false; panel.hidden = true; level(next ? '…' : 1); render();
    historyView.reset();
  }
  user = next; setTimeout(evaluate,0);
}
client.auth.onAuthStateChange((event,session) => {
  if (event === 'PASSWORD_RECOVERY') recovery = true;
  account(session?.user || null);
});
const initialEpoch = epoch;
client.auth.getSession().then(({data,error}) => {
  if (!error && epoch === initialEpoch) account(data.session?.user || null);
}).catch(() => {});
render();
