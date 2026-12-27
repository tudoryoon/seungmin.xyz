'use strict';
(() => {
  const defaults = [
    {id:'pushup', name:'팔굽혀펴기', amount:'50개'},
    {id:'squat', name:'스쿼트', amount:'50개'},
    {id:'plank', name:'플랭크', amount:'3세트'},
    {id:'pelvic', name:'골반저근 운동', amount:''}
  ];
  const normalize = value => String(value || '').trim().replace(/\s+/g, ' ');
  const dayKey = date => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
  const date = key => new Date(`${key}T12:00:00Z`);
  const done = (record, now = dayKey(new Date())) => record.completed !== false && record.date <= now;
  // One version per effective date keeps past days independent of subsequent edits.
  const routineAt = (versions, key) => versions.find(item => item.date <= key)?.items || defaults;
  const weeklyGoal = 4;
  function completedRoutine(versions, checks, key, today) {
    const checked = checks.get(key)?.checked;
    if (key > today || !checked?.length) return false;
    const routine = routineAt(versions, key);
    return routine.length > 0 && routine.every(item => checked.includes(item.id));
  }
  function currentWeek(versions, checks, today) {
    // Shift calendar dates in UTC after determining today's date in Seoul.
    const day = date(today);
    day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
    return Array.from('월화수목금토일', label => {
      const key = day.toISOString().slice(0, 10);
      day.setUTCDate(day.getUTCDate() + 1);
      return {key, label, success:completedRoutine(versions, checks, key, today)};
    });
  }
  const dailyId = (key, plan) => `35d110c4-511d-4f45-8b0${plan ? 1 : 2}-0000${key.replaceAll('-', '')}`;
  window.workoutModel = {defaults, dayKey, done, currentWeek};
  window.createWorkoutJournal = ({getRecords, row, save, isBusy}) => {
    const $ = id => document.getElementById(id);
    const cloud = window.journalCloud;
    let selected = dayKey(new Date()), month = selected.slice(0, 7);
    let saving = false, editingDay;
    const dialog = $('routine-dialog'), fields = $('routine-fields');
    const make = (tag, text, className) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    };
    function suggestions() {
      let extra = cloud?.user?.user_metadata?.workout_types;
      if (!cloud?.user) {
        try { extra = JSON.parse(localStorage.getItem('seungmin-workout-types-v1')); } catch {}
      }
      return ['런닝','케틀벨 스윙','푸시업','스쿼트','플랭크',...(Array.isArray(extra) ? extra : [])];
    }
    function options(value) {
      $('workout-type').replaceChildren(...[...new Set([value,...suggestions()])].map(name => make('option', name)));
      $('workout-type').value = value;
    }
    function history() {
      const versions = [], checks = new Map(), legacy = [];
      for (const item of getRecords() || []) {
        if (item.kind !== 'workout') continue;
        if (item.routineKind === 'plan') versions.push(item);
        else if (item.routineKind === 'day') checks.set(item.date, item);
        else legacy.push(item);
      }
      versions.sort((a,b) => b.date.localeCompare(a.date));
      return {versions, checks, legacy};
    }
    function renderWeek(versions, checks, now, loading) {
      const week = currentWeek(versions, checks, now);
      const count = week.filter(day => day.success).length;
      const status = $('workout-week-count');
      status.textContent = loading ? '불러오는 중…' : `${count} / ${weeklyGoal}회${count >= weeklyGoal ? ' · 목표 달성' : ''}`;
      $('workout-week-days').replaceChildren(...week.map(({key,label,success}) => {
        const day = make('li', label);
        if (key === now) day.setAttribute('aria-current','date');
        const result = loading ? '확인 중' : success ? '루틴 완료' : key > now ? '예정' : '미완료';
        day.title = `${key} · ${result}`;
        day.setAttribute('aria-label', `${label}요일, ${day.title}`);
        const mark = make('span');
        if (success) {
          const icon = make('i'); icon.dataset.lucide = 'check'; mark.append(icon);
          day.className = 'success';
        }
        day.append(mark);
        return day;
      }));
    }
    let rollover;
    function render() {
      const records = getRecords(), {versions,checks,legacy} = history();
      const now = dayKey(new Date());
      renderWeek(versions, checks, now, records === null);
      clearTimeout(rollover);
      if (document.body.dataset.view === 'workout') {
        const midnight = Date.parse(now + 'T00:00:00+09:00') + 86400000;
        rollover = setTimeout(render, Math.max(100, midnight - Date.now() + 50));
      }
      const blocked = records === null || saving || isBusy() || (cloud && !cloud.ready);
      $('edit-routine').disabled = Boolean(blocked);
      let successfulDays = 0;
      const [year, number] = month.split('-').map(Number);
      $('workout-month-title').textContent = `${year}년 ${number}월`;
      const offset = date(`${month}-01`).getUTCDay(), days = new Date(Date.UTC(year, number, 0)).getUTCDate();
      const grid = $('workout-grid'); grid.replaceChildren();
      grid.setAttribute('aria-busy', String(records === null));
      for (let index = 0; index < Math.ceil((offset + days) / 7) * 7; index++) {
        const day = index - offset + 1;
        if (day < 1 || day > days) {grid.append(make('div', undefined, 'blank')); continue;}
        const key = `${month}-${String(day).padStart(2, '0')}`;
        const entries = legacy.filter(item => item.date === key);
        const count = routineAt(versions,key).filter(item => checks.get(key)?.checked.includes(item.id)).length;
        const completed = entries.filter(item => done(item, now)).length + count;
        if (completedRoutine(versions, checks, key, now)) successfulDays++;
        const button = make('button', undefined, 'day'); button.dataset.date = key;
        button.classList.toggle('today', key === now); button.classList.toggle('selected', key === selected);
        button.setAttribute('aria-pressed', String(key === selected));
        button.setAttribute('aria-label', `${key}, 운동 ${completed}개 완료`);
        const marks = make('span', undefined, 'day-count'); marks.setAttribute('aria-hidden', 'true');
        if (completed) marks.append(make('span', String(completed), 'routine-mark'));
        if (entries.some(item => !done(item, now))) marks.append(make('span', undefined, 'workout-dot planned'));
        button.append(make('span', String(day), 'day-number'), marks);
        button.addEventListener('click', () => {selected = key; render(); grid.querySelector(`[data-date="${key}"]`)?.focus({preventScroll:true});});
        grid.append(button);
      }
      $('workout-summary').textContent = records === null ? '불러오는 중…' : `루틴 완료 ${successfulDays}일`;
      $('workout-selected-date').textContent = `${Number(selected.slice(5, 7))}월 ${Number(selected.slice(8))}일`;
      const key = selected, items = routineAt(versions,key), checked = checks.get(key)?.checked || [];
      $('routine-count').textContent = records === null ? '' : `${items.filter(item=>checked.includes(item.id)).length} / ${items.length}`;
      const list = $('routine-list');
      list.replaceChildren();
      if (records !== null) for (const item of items) {
        const label = make('label', undefined, 'routine-row');
        const box = make('input'); box.type = 'checkbox'; box.checked = checked.includes(item.id);
        box.disabled = blocked || key > now;
        box.setAttribute('aria-label', `${item.name} 완료`);
        box.addEventListener('change', async () => {
          if (saving || isBusy() || selected !== key || key > dayKey(new Date())) { render(); return; }
          const next = box.checked ? [...checked,item.id] : checked.filter(id => id !== item.id);
          saving = true;
          list.querySelectorAll('input').forEach(input => input.disabled = true);
          $('edit-routine').disabled = true;
          try {
            await save({kind:'workout',routineKind:'day',id:dailyId(key,false),date:key,title:'운동 체크',checked:next});
          } finally { saving = false; render(); }
        });
        label.append(box,make('span',item.name),make('span',item.amount,'routine-amount'));
        list.append(label);
      }
      const entries = legacy.filter(item => item.date === selected);
      const previous = $('workout-list');
      const expanded = previous.dataset.date === key && previous.querySelector('details')?.open;
      previous.dataset.date = key;
      previous.replaceChildren();
      if (entries.length) {
        const details = make('details');
        details.open = Boolean(expanded);
        details.append(make('summary', '기존 기록 ' + entries.length + '건'),...entries.map(row));
        previous.append(details);
      }
      window.lucide?.createIcons();
    }
    function moveMonth(delta) {
      const [year, number] = month.split('-').map(Number);
      month = new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7);
      selected = month + '-01'; render();
    }
    $('workout-previous').addEventListener('click', () => moveMonth(-1));
    $('workout-next').addEventListener('click', () => moveMonth(1));
    $('workout-today').addEventListener('click', () => {selected = dayKey(new Date()); month = selected.slice(0, 7); render();});
    function updateButtons() {
      $('add-routine').disabled = fields.children.length >= 35;
      fields.querySelectorAll('button').forEach(button => button.disabled = fields.children.length === 1);
    }
    function addField(item) {
      const line = make('div',undefined,'routine-field');
      line.dataset.id = item.id;
      const name = make('input'), amount = make('input');
      name.value = item.name; name.maxLength = 40; name.required = true;
      if (!item.name) name.setAttribute('list','routine-suggestions');
      name.placeholder = '운동 이름';
      amount.value = item.amount; amount.maxLength = 20; amount.placeholder = '예: 50개';
      const title = make('label','운동 이름'), target = make('label','목표량');
      title.append(name); target.append(amount);
      const remove = make('button',undefined,'workout-icon'), icon = make('i');
      icon.dataset.lucide = 'trash-2'; remove.append(icon);
      remove.type = 'button'; remove.title = '항목 삭제';
      remove.setAttribute('aria-label', (item.name || '새 운동') + ' 삭제');
      remove.addEventListener('click',()=>{line.remove();updateButtons();});
      line.append(title,target,remove); fields.append(line);
      return name;
    }
    $('edit-routine').addEventListener('click',()=>{
      if (saving || isBusy() || getRecords() === null) return;
      editingDay = dayKey(new Date());
      $('routine-since').textContent = `${editingDay.replaceAll('-', '.')}부터 적용`;
      $('routine-error').textContent = '';
      $('routine-suggestions').replaceChildren(...suggestions().map(name => make('option',name)));
      fields.replaceChildren();
      routineAt(history().versions,editingDay).forEach(addField);
      updateButtons(); window.lucide?.createIcons(); dialog.showModal();
    });
    $('add-routine').addEventListener('click',()=>{
      const name = addField({id:crypto.randomUUID(),name:'',amount:''});
      updateButtons();window.lucide?.createIcons();name.focus();
    });
    $('close-routine').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
    $('routine-form').addEventListener('submit',async event=>{
      event.preventDefault();
      if (saving || isBusy()) return;
      const items = [...fields.children].map(line=>{
        const [name,amount] = line.querySelectorAll('input');
        return {id:line.dataset.id,name:normalize(name.value),amount:normalize(amount.value)};
      });
      const error = $('routine-error');
      if (!items.length || items.some(item=>!item.name)) {error.textContent='운동 이름을 입력해 주세요.';return;}
      if (new Set(items.map(item=>item.name.toLowerCase())).size !== items.length) {error.textContent='중복된 운동 이름이 있어요.';return;}
      if (editingDay !== dayKey(new Date())) {error.textContent='날짜가 바뀌었어요. 다시 열어 주세요.';return;}
      saving = true; dialog.inert = true;
      try {
        const saved = await save({kind:'workout',routineKind:'plan',id:dailyId(editingDay,true),date:editingDay,title:'기본 루틴',items});
        if (saved) dialog.close();
        else error.textContent='루틴을 저장하지 못했습니다. 다시 시도해 주세요.';
      } finally {saving=false;dialog.inert=false;render();}
    });
    window.addEventListener('journal-account',()=>dialog.close());
    document.addEventListener('visibilitychange',()=>{if (!document.hidden && document.body.dataset.view === 'workout') render();});
    return {render,options,selected:()=>selected,select(key){selected=key;month=key.slice(0,7);}};
  };
})();
