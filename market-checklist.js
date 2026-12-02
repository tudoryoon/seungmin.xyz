const $ = id => document.getElementById(`market-checklist${id ? '-' + id : ''}`);
const panel = $('');
const client = window.realmClient;
const drafts = new Map();
let recovery = location.hash.includes('type=recovery') || new URLSearchParams(location.search).get('recovery') === '1';
let userId, day, state, epoch = 0;
let loading = false, writing = false, failure = '';

const editable = () => state && state.day === state.today;
const draft = () => drafts.get(day);
const canWrite = () => editable() && !loading && !writing && !failure;

function getDraft() {
  if (!draft()) drafts.set(day, {revision:state.revision, items:null, comment:state.comment});
  return draft();
}

function controls() {
  const pending = draft(), editing = Boolean(pending?.items), ready = canWrite();
  $('edit-actions').hidden = !editable();
  $('edit').hidden = editing;
  $('add').hidden = $('cancel').hidden = !editing;
  $('edit').disabled = !ready;
  $('cancel').disabled = writing;
  $('add').disabled = !ready || pending?.items?.length >= 40;
  $('save').hidden = !editable();
  $('save').disabled = !ready || !(editing || (pending && pending.comment !== state.comment));
  $('note').disabled = !ready;
  $('items').querySelectorAll('input,button').forEach(node => { node.disabled = !ready; });
  $('retry').hidden = !failure;
  panel.setAttribute('aria-busy', String(loading || writing));
  $('status').textContent = loading ? '불러오는 중…' : writing ? '저장 중…' : failure
    || (state && !editable() && !state.revision ? '저장된 체크 기록이 없어요.' : '');
}

function render() {
  const pending = draft();
  const items = pending?.items || state?.items || [];
  $('count').textContent = state ? `${items.filter(item => item.checked).length} / ${items.length}` : '';
  $('items').replaceChildren(...items.map((item, index) => {
    const row = document.createElement('li');
    const input = document.createElement('input');
    if (pending?.items) {
      row.className = 'market-checklist-edit-row';
      input.type = 'text'; input.value = item.title; input.maxLength = 120;
      input.setAttribute('aria-label', `체크 항목 ${index + 1}`);
      input.addEventListener('input', () => { item.title = input.value; });
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = '삭제';
      remove.setAttribute('aria-label', `체크 항목 ${index + 1} 삭제`);
      remove.addEventListener('click', () => {
        pending.items.splice(index, 1);
        render();
        ($('items').querySelectorAll('input')[Math.min(index, pending.items.length - 1)] || $('add')).focus();
      });
      row.append(input, remove);
    } else {
      input.type = 'checkbox'; input.checked = item.checked;
      input.dataset.checkId = item.id;
      const label = document.createElement('label'), title = document.createElement('span');
      title.textContent = item.title;
      label.append(input, title); row.append(label);
      input.addEventListener('change', () => {
        const checked = input.checked;
        write(items.map(entry => entry.id === item.id ? {...entry, checked} : entry), state.comment, false, item.id);
      });
    }
    return row;
  }));
  $('comment').hidden = !state || (!editable() && !state.comment);
  $('note').hidden = !editable();
  $('note').value = editable() ? pending?.comment ?? state.comment : '';
  $('saved-note').hidden = !state || editable();
  $('saved-note').textContent = !editable() ? state?.comment || '' : '';
  controls();
}

function errorMessage(error) {
  if (error?.message === 'CHECKLIST_CHANGED') return '다른 화면에서 수정됐어요. 다시 불러와 주세요.';
  if (error?.message === 'DAY_CHANGED') return '날짜가 바뀌었어요. 오늘 노트를 다시 열어 주세요.';
  if (error?.message === 'INVALID_CHECKLIST') return '항목은 40개까지, 항목 이름은 120자까지 입력할 수 있어요.';
  return '체크 목록을 저장하거나 불러오지 못했어요.';
}

async function sync(force = false) {
  const visible = userId && !recovery && !document.body.classList.contains('session-checking')
    && document.body.dataset.view === 'calendar' && !document.getElementById('schedule-notebook').hidden;
  panel.hidden = !visible;
  const selected = window.journalCalendar?.range().selected;
  if (!visible || !selected || writing || (day === selected && (!force || loading))) return;
  const token = ++epoch;
  day = selected; state = null; loading = true; failure = '';
  render();
  try {
    const {data,error} = await client.rpc('daily_market_checklist', {p_day:selected});
    if (token !== epoch) return;
    if (error) throw error;
    if (data?.day !== selected || !Array.isArray(data.items) || typeof data.comment !== 'string') throw new Error('INVALID_STATE');
    state = data;
    if (draft() && draft().revision !== data.revision) failure = errorMessage({message:'CHECKLIST_CHANGED'});
  } catch (error) {
    if (token === epoch) failure = errorMessage(error);
  } finally {
    if (token === epoch) { loading = false; render(); }
  }
}

async function write(items, comment, saveDraft, focusId) {
  if (!canWrite()) return;
  const token = epoch, savedDay = day;
  writing = true;
  controls();
  try {
    const {data,error} = await client.rpc('daily_market_checklist', {
      p_day:savedDay, p_revision:state.revision, p_items:items, p_comment:comment
    });
    if (token !== epoch) return;
    if (error) throw error;
    if (data?.day !== savedDay || !Array.isArray(data.items)) throw new Error('INVALID_STATE');
    state = data;
    if (saveDraft) drafts.delete(day);
    else if (draft()) draft().revision = data.revision;
  } catch (error) {
    if (token === epoch) failure = errorMessage(error);
  } finally {
    if (token === epoch) {
      writing = false;
      render();
      if (focusId && window.journalCalendar?.range().selected === savedDay && !panel.hidden) {
        [...$('items').querySelectorAll('input')].find(input => input.dataset.checkId === focusId)?.focus({preventScroll:true});
      }
      sync();
    }
  }
}

$('edit').addEventListener('click', () => {
  getDraft().items = state.items.map(item => ({...item}));
  render();
  ($('items').querySelector('input') || $('add')).focus();
});
$('add').addEventListener('click', () => {
  draft().items.push({id:crypto.randomUUID(), title:'', checked:false});
  render();
  $('items').lastElementChild.querySelector('input').focus();
});
$('cancel').addEventListener('click', () => {
  draft().items = null;
  if (draft().comment === state.comment) drafts.delete(day);
  render();
  $('edit').focus();
});
$('note').addEventListener('input', () => {
  const pending = getDraft();
  pending.comment = $('note').value;
  if (!pending.items && pending.comment === state.comment) drafts.delete(day);
  controls();
});
$('save').addEventListener('click', () => {
  const pending = draft();
  const items = (pending.items || state.items).map(item => ({...item, title:item.title.trim()}));
  if (items.some(item => !item.title)) {
    $('status').textContent = '빈 항목에 이름을 입력하거나 삭제해 주세요.';
    return;
  }
  write(items, pending.comment, true);
});
$('retry').addEventListener('click', () => {
  if (draft() && !confirm('저장하지 않은 체크 목록 변경을 버리고 다시 불러올까요?')) return;
  drafts.delete(day);
  sync(true);
});
window.addEventListener('journal-calendar-range', () => sync());
window.addEventListener('journal-view', () => sync());
document.getElementById('refresh-records').addEventListener('click', () => sync(!draft()));
window.addEventListener('focus', () => sync(!draft()));
window.addEventListener('beforeunload', event => {
  if (writing || drafts.size) { event.preventDefault(); event.returnValue = ''; }
});
new MutationObserver(() => sync()).observe(document.body, {
  attributes:true, attributeFilter:['class','data-view','data-schedule-mode']
});

function account(nextId) {
  if (nextId !== userId) {
    userId = nextId; epoch++; drafts.clear();
    day = state = null; loading = writing = false; failure = '';
    render();
  }
  setTimeout(() => sync(), 0);
}
client.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') recovery = true;
  account(session?.user?.id);
});
const initialEpoch = epoch;
client.auth.getSession().then(({data,error}) => {
  if (!error && epoch === initialEpoch) account(data.session?.user?.id);
}).catch(() => {});
