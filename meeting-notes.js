const $ = id => document.getElementById('meeting-' + id);
const gate = $('gate'), workspace = $('workspace'), editor = $('editor');
const picker = $('day'), history = $('history'), book = $('book');
const route = $('route'), memo = $('memo'), status = $('status');
const endpoint = '/api/meeting-notes';
const dayFormat = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'full', timeZone: 'UTC' });
const today = () => new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: 'Asia/Seoul' }).format(new Date());
const moveDay = (day, offset) => {
  const next = new Date(day + 'T12:00:00Z');
  next.setUTCDate(next.getUTCDate() + offset);
  return next.toISOString().slice(0, 10);
};

let day = today(), active = false, activeRun = 0, draft = null;
let busy = false, loaded = false, revision = null, days = [];
let saved = { route: '', memo: '' };
const dirty = () => loaded && (route.value !== saved.route || memo.value !== saved.memo);
const forgetChanges = () => !dirty() || confirm('저장하지 않은 변경사항을 지울까?');
const dateLabel = value => dayFormat.format(new Date(value + 'T12:00:00Z'));

book.querySelector('.notebook-binding').replaceChildren(...Array.from({ length: 6 }, () => document.createElement('span')));

async function api(method, query = '', body) {
  const { data: account, error } = await window.realmClient.auth.getSession();
  if (error || !account?.session?.access_token) throw Object.assign(new Error('account'), { status: 401 });
  const headers = { Authorization: 'Bearer ' + account.session.access_token };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(endpoint + query, {
    method, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function setControls(value) {
  busy = value;
  for (const field of [...gate.elements, ...editor.elements, picker, history, $('prev'), $('next'), $('today'), $('lock'), $('retry')]) {
    field.disabled = value;
  }
  for (const field of editor.elements) field.disabled = value || !loaded;
  $('prev').disabled ||= day <= picker.min;
  $('next').disabled ||= day >= picker.max;
}

function setDays() {
  history.replaceChildren(new Option(days.length ? '날짜 선택' : '기록 없음', ''));
  for (const date of days) history.add(new Option(dateLabel(date), date));
  history.value = days.includes(day) ? day : '';
  $('delete').hidden = !revision;
}

function clearNote() {
  route.value = memo.value = '';
  saved = { route: '', memo: '' };
  loaded = false;
  revision = null;
  days = [];
  setDays();
}

function showGate(message = '') {
  draft = null;
  clearNote();
  workspace.hidden = $('lock').hidden = $('retry').hidden = true;
  gate.hidden = false;
  status.textContent = message;
}

function showError(error) {
  status.textContent = ({
    unconfigured: '노트 서버 설정을 준비 중입니다.',
    account: '개인일정에 다시 접속해 주세요.',
    password: '비밀번호가 맞지 않습니다.',
    limited: '시도 횟수를 초과했습니다. 잠시 후 다시 시도해 주세요.',
    conflict: '다른 기기에서 기록을 바꿨어요. 다시 불러와 주세요.',
    invalid: '입력 내용을 확인해 주세요.'
  })[error.message] || '연결하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

async function load(nextDay = day) {
  const run = ++activeRun, previous = day;
  setControls(true);
  status.textContent = '불러오는 중…';
  $('retry').hidden = true;
  try {
    const result = await api('GET', '?day=' + encodeURIComponent(nextDay));
    if (!active || run !== activeRun) return;
    day = nextDay;
    picker.value = day;
    saved = { route: result.note?.route ?? '', memo: result.note?.memo ?? '' };
    revision = result.note?.revision ?? null;
    const pending = draft?.day === day && draft.revision === revision ? draft : saved;
    route.value = pending.route;
    memo.value = pending.memo;
    const changedWhileAway = draft?.day === day && draft.revision !== revision;
    draft = null;
    days = result.days;
    setDays();
    gate.hidden = true;
    workspace.hidden = $('lock').hidden = false;
    loaded = true;
    status.textContent = changedWhileAway ? '다른 기기에서 변경한 기록을 불러왔어요.' : '';
    if (previous !== day && !document.body.classList.contains('reduced-motion')) {
      delete book.dataset.turn;
      requestAnimationFrame(() => {
        if (active && run === activeRun) book.dataset.turn = day > previous ? 'next' : 'previous';
      });
    }
  } catch (error) {
    if (!active || run !== activeRun) return;
    if (error.status === 401 && error.message === 'locked') {
      showGate();
      $('pin').disabled = false;
      $('pin').focus({ preventScroll: true });
    }
    else {
      showError(error);
      $('retry').hidden = false;
      picker.value = day;
      history.value = days.includes(day) ? day : '';
    }
  } finally {
    if (run === activeRun) setControls(false);
  }
}

function turn(next) {
  picker.value = day;
  history.value = days.includes(day) ? day : '';
  if (busy || !next || next === day || next < picker.min || next > picker.max || !forgetChanges()) return;
  void load(next);
}

async function changeNote(method) {
  const run = activeRun;
  const input = { route: route.value, memo: memo.value, revision };
  setControls(true);
  try {
    const result = await api(method, '?day=' + day, input);
    if (!active || run !== activeRun) return;
    if (method === 'DELETE') {
      route.value = memo.value = '';
      revision = null;
      days = days.filter(date => date !== day);
    } else {
      revision = result.revision;
      days = [...new Set([day, ...days])].sort().reverse();
    }
    saved = { route: route.value, memo: memo.value };
    setDays();
    status.textContent = method === 'DELETE' ? '삭제했어요.' : '저장했어요.';
  } catch (error) {
    if (!active || run !== activeRun) return;
    if (error.status === 401) showGate('접속 시간이 만료됐어요.');
    else {
      showError(error);
      $('retry').hidden = error.status !== 409;
    }
  } finally {
    if (run === activeRun) setControls(false);
  }
}

gate.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const run = activeRun;
  const password = $('pin').value;
  setControls(true);
  status.textContent = '확인 중…';
  try {
    await api('POST', '', { password });
    if (active && run === activeRun) {
      $('pin').value = '';
      await load();
    }
  } catch (error) {
    if (active && run === activeRun) showError(error);
  } finally {
    if (run === activeRun) {
      setControls(false);
      $('pin').focus();
      $('pin').select();
    }
  }
});
editor.addEventListener('submit', event => {
  event.preventDefault();
  if (busy || !loaded) return;
  if (!route.value.trim() && !memo.value.trim()) {
    status.textContent = revision ? '기록을 비우려면 삭제 버튼을 눌러 주세요.' : '동선이나 메모를 적어 주세요.';
    return;
  }
  void changeNote('PUT');
});
$('delete').addEventListener('click', () => {
  if (!busy && revision && confirm(dateLabel(day) + ' 기록을 삭제할까?')) void changeNote('DELETE');
});
$('lock').addEventListener('click', async () => {
  if (busy || !forgetChanges()) return;
  const run = activeRun;
  setControls(true);
  try {
    await api('DELETE', '?action=lock');
    if (active && run === activeRun) {
      showGate();
      setControls(false);
      $('pin').focus();
    }
  } catch (error) {
    if (active && run === activeRun) showError(error);
  } finally {
    if (run === activeRun) setControls(false);
  }
});
picker.addEventListener('change', () => turn(picker.value));
history.addEventListener('change', () => turn(history.value));
$('prev').addEventListener('click', () => turn(moveDay(day, -1)));
$('next').addEventListener('click', () => turn(moveDay(day, 1)));
$('today').addEventListener('click', () => turn(today()));
$('retry').addEventListener('click', () => { if (!busy && forgetChanges()) void load(); });
book.addEventListener('animationend', () => delete book.dataset.turn);

function setActive(open) {
  if (open === active) return;
  active = open;
  if (open) { void load(); return; }
  activeRun++;
  if (dirty()) draft = { day, revision, route: route.value, memo: memo.value };
  clearNote();
  $('pin').value = '';
  gate.hidden = workspace.hidden = $('lock').hidden = $('retry').hidden = true;
  status.textContent = '';
  delete book.dataset.turn;
}
function updateActive() {
  const { view, scheduleMode } = document.body.dataset;
  setActive(view === 'calendar' && scheduleMode === 'meeting' && !!window.journalCloud?.user);
}
window.addEventListener('journal-schedule-mode', updateActive);
window.addEventListener('journal-view', updateActive);
window.addEventListener('journal-account', () => {
  updateActive();
  if (!window.journalCloud?.user) draft = null;
});
window.addEventListener('pagehide', () => setActive(false));
window.addEventListener('pageshow', updateActive);
window.addEventListener('beforeunload', event => {
  if (!dirty() && !draft) return;
  event.preventDefault();
  event.returnValue = '';
});
updateActive();
