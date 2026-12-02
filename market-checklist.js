import {inspectFile} from './library-store.js?v=20260924-2';

const $ = id => document.getElementById(`market-checklist${id ? '-' + id : ''}`);
const panel = $('');
const client = window.realmClient;
const drafts = new Map();
let recovery = location.hash.includes('type=recovery') || new URLSearchParams(location.search).get('recovery') === '1';
let userId, day, state, epoch = 0;
let loading = false, writing = false, failure = '', photoError = '';
const photoPreviews = new Map();
const photoBucket = () => client.storage.from('market-checklist-images');
const maxPhotoSize = 5 * 1024 * 1024;

const editable = () => state && state.day === state.today;
const draft = () => drafts.get(day);
const canWrite = () => editable() && !loading && !writing && !failure;

function getDraft() {
  if (!draft()) drafts.set(day, {revision:state.revision, items:null, comment:state.comment, itemNotes:new Map(), itemPhotos:new Map()});
  return draft();
}

function clearCleanDraft() {
  const pending = draft();
  if (pending && !pending.items && !pending.itemNotes.size && !pending.itemPhotos.size && pending.comment === state.comment) drafts.delete(day);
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
  $('save').disabled = !ready || !(editing || (pending && (pending.comment !== state.comment || pending.itemNotes.size || pending.itemPhotos.size)));
  $('note').disabled = !ready;
  $('items').querySelectorAll('input,button,textarea').forEach(node => {
    const itemId = node.dataset.saveItemNote;
    node.disabled = !ready || (itemId && !pending?.itemNotes.has(itemId) && !pending?.itemPhotos.has(itemId));
  });
  $('retry').hidden = !failure;
  panel.setAttribute('aria-busy', String(loading || writing));
  $('status').textContent = loading ? '불러오는 중…' : writing ? '저장 중…' : failure || photoError
    || (state && !editable() && !state.revision ? '저장된 체크 기록이 없어요.' : '');
}

function itemPhotoSource(item) {
  if (!editable()) return item.image_path;
  const pending = draft()?.itemPhotos.get(item.id);
  return pending === null ? null : pending?.file || item.image_path;
}

function prunePhotoPreviews() {
  const used = new Set([state?.image_path, ...(state?.items || []).map(itemPhotoSource)]);
  for (const [source, preview] of photoPreviews) {
    if (used.has(source)) continue;
    if (preview.url) URL.revokeObjectURL(preview.url);
    photoPreviews.delete(source);
  }
}

function renderPhoto(container, source, description) {
  container.replaceChildren();
  if (!source) return;
  let preview = photoPreviews.get(source);
  if (!preview) {
    preview = {};
    photoPreviews.set(source, preview);
    if (typeof source !== 'string') preview.url = URL.createObjectURL(source);
    else preview.download = photoBucket().download(source).then(({data,error}) => {
      if (error || !data) throw error || new Error('PHOTO_UNAVAILABLE');
      if (photoPreviews.get(source) !== preview) return null;
      preview.url = URL.createObjectURL(data);
      return preview.url;
    });
  }
  const image = document.createElement('img');
  image.className = 'market-checklist-image'; image.alt = description;
  image.loading = 'lazy'; image.hidden = true;
  container.append(image);
  const show = url => { if (url) { image.src = url; image.hidden = false; } };
  if (preview.url) show(preview.url);
  else preview.download.then(show).catch(() => {
    if (photoPreviews.get(source) === preview) photoPreviews.delete(source);
    const status = document.createElement('p');
    status.className = 'market-checklist-image-status'; status.textContent = '이미지를 불러오지 못했어요.';
    image.replaceWith(status);
  });
}

function renderItemNote(row, item) {
  const saved = item.note || '';
  const attachment = document.createElement('div');
  attachment.className = 'market-checklist-image-attachment';
  const paintPhoto = () => renderPhoto(attachment, itemPhotoSource(item), `${item.title} 코멘트 이미지`);
  if (!editable()) {
    if (saved) {
      const note = document.createElement('p');
      note.className = 'market-checklist-item-note'; note.textContent = saved;
      row.append(note);
    }
    if (item.image_path) { row.append(attachment); paintPhoto(); }
    return;
  }

  const edit = document.createElement('button');
  const form = document.createElement('form');
  const input = document.createElement('textarea');
  const save = document.createElement('button');
  const cancel = document.createElement('button');
  const removePhoto = document.createElement('button');
  const buttons = document.createElement('div');
  const status = document.createElement('p');
  let pasteVersion = 0;
  edit.type = 'button'; edit.className = 'market-checklist-note-toggle';
  edit.dataset.editItemNote = item.id;
  edit.textContent = saved || '+ 코멘트';
  edit.setAttribute('aria-label', `${item.title} 코멘트 ${saved ? '수정' : '추가'}`);
  form.className = 'market-checklist-item-note-editor';
  form.hidden = !draft()?.itemNotes.has(item.id) && !draft()?.itemPhotos.has(item.id);
  edit.hidden = !form.hidden;
  input.rows = 2; input.maxLength = 600; input.value = draft()?.itemNotes.get(item.id) ?? saved;
  input.setAttribute('aria-label', `${item.title} 코멘트`);
  input.placeholder = '코멘트 입력 또는 이미지 붙여넣기';
  save.type = 'submit'; save.textContent = '저장'; save.dataset.saveItemNote = item.id;
  save.setAttribute('aria-label', `${item.title} 코멘트 저장`);
  cancel.type = 'button'; cancel.textContent = '취소';
  removePhoto.type = 'button'; removePhoto.textContent = '이미지 빼기';
  removePhoto.setAttribute('aria-label', `${item.title} 이미지 빼기`);
  status.className = 'market-checklist-image-status'; status.setAttribute('role','status');
  buttons.append(save, cancel, removePhoto); form.append(input, status, buttons); row.append(edit, form);
  function paintAttachment() {
    if (form.hidden) row.insertBefore(attachment, form);
    else form.insertBefore(attachment, buttons);
    removePhoto.hidden = !itemPhotoSource(item);
    paintPhoto(); prunePhotoPreviews();
  }
  paintAttachment();

  edit.addEventListener('click', () => { edit.hidden = true; form.hidden = false; paintAttachment(); input.focus(); });
  input.addEventListener('input', () => {
    if (input.value === saved) { draft()?.itemNotes.delete(item.id); clearCleanDraft(); }
    else getDraft().itemNotes.set(item.id, input.value);
    controls();
  });
  input.addEventListener('paste', async event => {
    const file = Array.from(event.clipboardData?.files || []).find(file => file.type.startsWith('image/'))
      || Array.from(event.clipboardData?.items || []).find(entry => entry.type.startsWith('image/'))?.getAsFile();
    if (!file || !canWrite()) return;
    event.preventDefault();
    const version = ++pasteVersion;
    status.textContent = '';
    if (!file.size || file.size > maxPhotoSize) { status.textContent = '이미지는 5MB까지 붙여넣을 수 있어요.'; return; }
    try {
      const info = await inspectFile(file.name ? file : new File([file], '붙여넣은 이미지'));
      if (info.kind !== 'image') throw new Error('NOT_AN_IMAGE');
      if (version !== pasteVersion || !form.isConnected || form.hidden || !canWrite()) return;
      getDraft().itemPhotos.set(item.id, {file, mime:info.mime, extension:info.extension});
      paintAttachment(); controls();
    } catch {
      if (version === pasteVersion && form.isConnected) status.textContent = '지원하는 이미지 형식은 JPG, PNG, WebP, GIF, AVIF예요.';
    }
  });
  removePhoto.addEventListener('click', () => {
    pasteVersion++;
    if (item.image_path) getDraft().itemPhotos.set(item.id, null);
    else draft()?.itemPhotos.delete(item.id);
    clearCleanDraft(); paintAttachment(); controls();
  });
  cancel.addEventListener('click', () => {
    pasteVersion++;
    draft()?.itemNotes.delete(item.id); draft()?.itemPhotos.delete(item.id); clearCleanDraft();
    input.value = saved; form.hidden = true; edit.hidden = false;
    status.textContent = ''; paintAttachment(); controls(); edit.focus();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!draft()?.itemNotes.has(item.id) && !draft()?.itemPhotos.has(item.id)) return;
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
  $('comment').hidden = !state || (!editable() && !state.comment && !state.image_path);
  $('note').hidden = !editable();
  $('note').value = editable() ? pending?.comment ?? state.comment : '';
  $('saved-note').hidden = !state || editable();
  $('saved-note').textContent = !editable() ? state?.comment || '' : '';
  renderPhoto($('legacy-photo'), state?.image_path, '전체 코멘트에 첨부한 이미지');
  prunePhotoPreviews();
  controls();
}

function errorMessage(error) {
  if (error?.message === 'CHECKLIST_CHANGED') return '다른 화면에서 수정됐어요. 다시 불러와 주세요.';
  if (error?.message === 'DAY_CHANGED') return '날짜가 바뀌었어요. 오늘 노트를 다시 열어 주세요.';
  if (error?.message === 'INVALID_CHECKLIST') return '항목은 40개까지, 항목 이름은 120자까지 입력할 수 있어요.';
  if (error?.message === 'INVALID_ITEM_NOTE') return '항목별 코멘트는 600자까지 입력할 수 있어요.';
  if (error?.message === 'INVALID_CHECKLIST_IMAGE') return '사진 첨부를 확인하지 못했어요. 다시 불러와 주세요.';
  return '체크 목록을 저장하거나 불러오지 못했어요.';
}

async function sync(force = false) {
  const visible = userId && !recovery && !document.body.classList.contains('session-checking')
    && document.body.dataset.view === 'calendar' && !document.getElementById('schedule-notebook').hidden;
  panel.hidden = !visible;
  const selected = window.journalCalendar?.range().selected;
  if (!visible || !selected || writing || (day === selected && (!force || loading))) return;
  const token = ++epoch;
  day = selected; state = null; loading = true; failure = photoError = '';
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
  const previousPaths = state.items.map(item => item.image_path).filter(Boolean);
  const pendingPhotos = saveDraft ? draft()?.itemPhotos : noteId && draft()?.itemPhotos.has(noteId)
    ? new Map([[noteId, draft().itemPhotos.get(noteId)]]) : undefined;
  const args = {p_day:savedDay,p_revision:state.revision,p_items:items,p_comment:comment};
  writing = true; photoError = '';
  controls();
  try {
    const imageChanges = new Map();
    for (const item of items) {
      if (!pendingPhotos?.has(item.id)) continue;
      const pendingPhoto = pendingPhotos.get(item.id);
      if (pendingPhoto && !pendingPhoto.path) {
        const path = `${userId}/${savedDay}/${crypto.randomUUID()}.${pendingPhoto.extension}`;
        try {
          const {error} = await photoBucket().upload(path, pendingPhoto.file, {contentType:pendingPhoto.mime, upsert:false});
          if (error) throw error;
          pendingPhoto.path = path;
        } catch {
          if (token === epoch) photoError = '이미지를 올리지 못했어요. 연결을 확인하고 다시 저장해 주세요.';
          return;
        }
      }
      if (token !== epoch) return;
      imageChanges.set(item.id, pendingPhoto?.path || null);
    }
    if (imageChanges.size) args.p_items = items.map(item => imageChanges.has(item.id)
      ? {...item, image_path:imageChanges.get(item.id)} : item);
    const {data,error} = await client.rpc('daily_market_checklist', args);
    if (token !== epoch) return;
    if (error) throw error;
    if (data?.day !== savedDay || !Array.isArray(data.items)) throw new Error('INVALID_STATE');
    for (const [id,path] of imageChanges) {
      if (data.items.find(item => item.id === id)?.image_path !== path) throw new Error('INVALID_CHECKLIST_IMAGE');
    }
    state = data;
    const retained = new Set([data.image_path, ...data.items.map(item => item.image_path)]);
    const removed = [...new Set(previousPaths.filter(path => !retained.has(path)))];
    if (removed.length) photoBucket().remove(removed).catch(() => {});
    if (saveDraft) drafts.delete(day);
    else if (draft()) {
      draft().revision = data.revision;
      if (noteId) { draft().itemNotes.delete(noteId); draft().itemPhotos.delete(noteId); }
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
    day = state = null; loading = writing = false; failure = photoError = '';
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
