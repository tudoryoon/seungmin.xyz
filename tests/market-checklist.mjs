import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const firstDay = '2026-12-02', nextDay = '2026-12-03';
const account = id => db.exec(`reset role; set role authenticated; set request.jwt.claim.sub='${id}'`);
const read = async day => (await db.query('select public.daily_market_checklist($1) as result',[day])).rows[0].result;
const save = async (day, revision, items, comment) => (await db.query(
  'select public.daily_market_checklist($1,$2,$3::jsonb,$4) as result',
  [day, revision, JSON.stringify(items), comment]
)).rows[0].result;

try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    insert into auth.users values ('${owner}'), ('${other}');
    create schema test; create table test.clock(value timestamptz);
    insert into test.clock values ('2026-12-02T14:59:59Z');
    create function test.now() returns timestamptz language sql as $$select value from test.clock$$;`);
  const sql = (await readFile(new URL('../supabase/daily-market-checklist.sql', import.meta.url),'utf8')).replaceAll('clock_timestamp()', 'test.now()');
  await db.exec(sql);
  await account(owner);
  const initial = await read(firstDay);
  assert.deepEqual(initial.items.map(item => item.title), [
    '시장 Breadth','지수 이평 추이','물가 및 금리','네오클라우드 CDS, HY스프레드',
    '프론티어AI ARR','유동성 (바젤III)','속도조절 리스크','DRAM Spot 현물가'
  ]);
  assert.equal(initial.revision,0);
  assert.deepEqual((await read('2026-12-01')).items,[]);
  await assert.rejects(save(firstDay,0,[initial.items[0],initial.items[0]],''),/INVALID_CHECKLIST/);
  await assert.rejects(save(firstDay,0,[{...initial.items[0],note:'가'.repeat(601)}],''),/INVALID_ITEM_NOTE/);
  const edited = [{...initial.items[0], checked:true, note:'항목별 코멘트'}, ...initial.items.slice(2), {
    id:'10000000-0000-4000-8000-000000000001', title:'  추가 항목  ', checked:false
  }];
  const snapshot = await save(firstDay,0,edited,'오늘 코멘트');
  assert.equal(snapshot.items.at(-1).title,'추가 항목');
  assert.deepEqual(await read(firstDay),snapshot);
  const oldClientItems = snapshot.items.map(({id,title,checked}) => ({id,title,checked}));
  const oldClientSave = await save(firstDay,snapshot.revision,oldClientItems,snapshot.comment);
  assert.equal(oldClientSave.items[0].note,'항목별 코멘트','an older client omitting notes does not erase them');
  await assert.rejects(save(firstDay,0,initial.items,''),/CHECKLIST_CHANGED/);
  await assert.rejects(db.query('select * from public.daily_market_checklists'), error => error.code === '42501');
  await account(other);
  assert.deepEqual(await read(firstDay),initial,'another account starts with the default template');
  await db.exec("reset role; update test.clock set value='2026-12-02T15:00:00Z'");
  await account(owner);
  const rollover = await read(nextDay);
  assert.equal(rollover.today,nextDay);
  assert.deepEqual(rollover.items,snapshot.items.map(item => ({...item, checked:false, note:''})));
  assert.equal(rollover.comment,'');
  const yesterday = await read(firstDay);
  assert.equal(yesterday.comment,'오늘 코멘트');
  assert.equal(yesterday.items[0].checked,true);
  assert.equal(yesterday.items[0].note,'항목별 코멘트');
  await assert.rejects(save(firstDay,1,[],''),/DAY_CHANGED/);
  await save(nextDay,0,[],'빈 목록');
  await db.exec("reset role; update test.clock set value='2026-12-05T00:00:00Z'");
  await db.exec(sql);
  await account(owner);
  assert.deepEqual((await read('2026-12-05')).items,[],'a deliberately empty template stays empty after skipped days and redeployment');
  await db.exec('reset role; set role anon');
  await assert.rejects(read(firstDay), error => error.code === '42501');
  await account(other);
  const {Window} = await import(process.env.DOM_MODULE || 'happy-dom');
  const window = new Window({url:'https://seungmin.xyz/test#calendar',settings:{disableCSSFileLoading:true,disableJavaScriptFileLoading:true}});
  try {
    window.document.write(await readFile(new URL('../test.html', import.meta.url),'utf8'));
    const $ = id => window.document.getElementById(id);
    let selected = '2026-12-05', authChanged;
    const until = async predicate => {
      for (let attempt = 0; attempt < 100 && !predicate(); attempt++) await new Promise(resolve => setTimeout(resolve, 10));
      assert.ok(predicate(), 'the checklist view settles');
    };
    window.journalCalendar = {range:() => ({selected})};
    window.realmClient = {
      auth:{getSession:async() => ({data:{session:{user:{id:other}}}}),onAuthStateChange:callback => { authChanged = callback; }},
      rpc: async (name, args) => {
        assert.equal(name,'daily_market_checklist');
        try {
          return {data:args.p_revision === undefined ? await read(args.p_day) : await save(args.p_day,args.p_revision,args.p_items,args.p_comment)};
        } catch (error) { return {error}; }
      }
    };
    window.document.body.classList.remove('session-checking');
    window.document.body.dataset.view = 'calendar';
    window.eval(await readFile(new URL('../market-checklist.js', import.meta.url),'utf8'));
    assert.equal($('market-checklist').hidden,true);
    $('schedule-notebook').hidden = false;
    window.document.body.dataset.scheduleMode = 'notebook';
    await until(() => $('market-checklist-count').textContent === '0 / 8');
    $('market-checklist-note').value = '관찰 메모';
    $('market-checklist-note').dispatchEvent(new window.Event('input'));
    $('market-checklist-items').querySelector('input').click();
    await until(() => $('market-checklist-count').textContent === '1 / 8');
    assert.equal($('market-checklist-note').value,'관찰 메모');
    assert.equal((await read(selected)).comment,'','checking does not silently send an unsaved comment');
    const noteRow = $('market-checklist-items').children[1];
    noteRow.querySelector('[data-edit-item-note]').click();
    const itemNote = noteRow.querySelector('textarea');
    itemNote.value = '이평 추이 메모';
    itemNote.dispatchEvent(new window.Event('input'));
    noteRow.querySelector('[data-save-item-note]').click();
    await until(() => $('market-checklist-items').children[1].querySelector('[data-edit-item-note]').textContent === '이평 추이 메모');
    assert.equal((await read(selected)).items[1].note,'이평 추이 메모');
    assert.equal($('market-checklist-note').value,'관찰 메모','an item save preserves the unsaved overall comment');
    $('market-checklist-items').querySelector('input').click();
    await until(() => $('market-checklist-count').textContent === '0 / 8');
    assert.equal((await read(selected)).items[1].note,'이평 추이 메모','a later check preserves the saved item note');
    $('market-checklist-edit').click();
    $('market-checklist-items').querySelector('button').click();
    $('market-checklist-add').click();
    const newItem = $('market-checklist-items').lastElementChild.querySelector('input');
    newItem.value = '변동성';
    newItem.dispatchEvent(new window.Event('input'));
    $('market-checklist-save').click();
    await until(() => $('market-checklist-items').lastElementChild.querySelector('label span')?.textContent === '변동성');
    assert.equal((await read(selected)).comment,'관찰 메모');
    await db.exec("reset role; update test.clock set value='2026-12-06T00:00:00Z'");
    await account(other);
    $('refresh-records').click();
    await until(() => !$('market-checklist-saved-note').hidden);
    assert.equal($('market-checklist-saved-note').textContent,'관찰 메모');
    assert.equal($('market-checklist-items').querySelector('input').disabled,true);
    assert.equal($('market-checklist-items').querySelector('.market-checklist-item-note').textContent,'이평 추이 메모');
    selected = '2026-12-06';
    window.dispatchEvent(new window.Event('journal-calendar-range'));
    await until(() => $('market-checklist-count').textContent === '0 / 8' && !$('market-checklist-note').disabled);
    assert.equal($('market-checklist-note').value,'');
    assert.ok([...$('market-checklist-items').querySelectorAll('[data-edit-item-note]')].every(button => button.textContent === '+ 코멘트'));
    authChanged('SIGNED_OUT', null);
    await until(() => $('market-checklist').hidden);
    assert.equal($('market-checklist-items').children.length,0);
  } finally { await window.happyDOM.close(); }
  console.log('PASS: daily market checklist defaults, edits, KST rollover, dated history, conflicts and access control.');
} finally { await db.close(); }
