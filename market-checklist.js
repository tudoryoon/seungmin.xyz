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
  if (!draft()) drafts.set(day, {revision:state.revision, items:null, comment:state.comment, itemNotes:new Map()});
  return draft();
}

function clearCleanDraft() {
  const pending = draft();
  if (pending && !pending.items && !pending.itemNotes.size && pending.comment === state.comment) drafts.delete(day);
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
  $('save').disabled = !ready || !(editing || (pending && (pending.comment !== state.comment || pending.itemNotes.size)));
  $('note').disabled = !ready;
  $('items').querySelectorAll('input,button,textarea').forEach(node => {
    node.disabled = !ready || (node.dataset.saveItemNote && !pending?.itemNotes.has(node.dataset.saveItemNote));
  });
  $('retry').hidden = !failure;
  panel.setAttribute('aria-busy', String(loading || writing));
  $('status').textContent = loading ? '불러오는 중…' : writing ? '저장 중…' : failure
    || (state && !editable() && !state.revision ? '저장된 체크 기록이 없어요.' : '');
}

function renderItemNote(row, item) {
  const saved = item.note || '';
  if (!editable()) {
    if (!saved) return;
    const note = document.createElement('p');
    note.className = 'market-checklist-item-note'; note.textContent = saved;
    row.append(note);
    return;
  }

  const edit = document.createElement('button');
  const form = document.createElement('form');
  const input = document.createElement('textarea');
  const save = document.createElement('button');
  const cancel = document.createElement('button');
  const buttons = document.createElement('div');
  edit.type = 'button'; edit.className = 'market-checklist-note-toggle';
  edit.dataset.editItemNote = item.id;
  edit.textContent = saved || '+ 코멘트';
  edit.setAttribute('aria-label', `${item.title} 코멘트 ${saved ? '수정' : '추가'}`);
  form.className = 'market-checklist-item-note-editor';
  form.hidden = !draft()?.itemNotes.has(item.id);
  edit.hidden = !form.hidden;
  input.rows = 2; input.maxLength = 600; input.value = draft()?.itemNotes.get(item.id) ?? saved;
  input.setAttribute('aria-label', `${item.title} 코멘트`);
  input.placeholder = '이 항목에 대한 코멘트';
  save.type = 'submit'; save.textContent = '저장'; save.dataset.saveItemNote = item.id;
  save.setAttribute('aria-label', `${item.title} 코멘트 저장`);
  cancel.type = 'button'; cancel.textContent = '취소';
  buttons.append(save, cancel); form.append(input, buttons); row.append(edit, form);

  edit.addEventListener('click', () => { edit.hidden = true; form.hidden = false; input.focus(); });
  input.addEventListener('input', () => {
    if (input.value === saved) { draft()?.itemNotes.delete(item.id); clearCleanDraft(); }
    else getDraft().itemNotes.set(item.id, input.value);
    controls();
  });
  cancel.addEventListener('click', () => {
    draft()?.itemNotes.delete(item.id); clearCleanDraft();
    input.value = saved; form.hidden = true; edit.hidden = false;
    controls(); edit.focus();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!draft()?.itemNotes.has(item.id)) return;
    const note = input.value.trim();
    write(state.items.map(entry => entry.id === item.id ? {...entry, note} : entry), state.comment, {noteId:item.id});
  });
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
        write(items.map(entry => entry.id === item.id ? {...entry, checked} : entry), state.comment, {checkId:item.id});
      });
      renderItemNote(row, item);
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
  if (error?.message === 'INVALID_ITEM_NOTE') return '항목별 코멘트는 600자까지 입력할 수 있어요.';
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

async function write(items, comment, {saveDraft = false, checkId, noteId} = {}) {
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
    else if (draft()) {
      draft().revision = data.revision;
      if (noteId) draft().itemNotes.delete(noteId);
      clearCleanDraft();
    }
  } catch (error) {
    if (token === epoch) failure = errorMessage(error);
  } finally {
    if (token === epoch) {
      writing = false;
      render();
      if ((checkId || noteId) && window.journalCalendar?.range().selected === savedDay && !panel.hidden) {
        const target = checkId
          ? [...$('items').querySelectorAll('input')].find(input => input.dataset.checkId === checkId)
          : [...$('items').querySelectorAll('[data-edit-item-note]')].find(button => button.dataset.editItemNote === noteId);
        target?.focus({preventScroll:true});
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
  clearCleanDraft();
  render();
  $('edit').focus();
});
$('note').addEventListener('input', () => {
  const pending = getDraft();
  pending.comment = $('note').value;
  clearCleanDraft();
  controls();
});
$('save').addEventListener('click', () => {
  const pending = draft();
  const items = (pending.items || state.items).map(item => ({...item, title:item.title.trim(),
    note:(pending.itemNotes.get(item.id) ?? item.note ?? '').trim()}));
  if (items.some(item => !item.title)) {
    $('status').textContent = '빈 항목에 이름을 입력하거나 삭제해 주세요.';
    return;
  }
  write(items, pending.comment, {saveDraft:true});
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
