import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {inspectFile} from '../library-store.js';

const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const firstDay = '2026-12-02', nextDay = '2026-12-03';
const account = id => db.exec(`reset role; set role authenticated; set request.jwt.claim.sub='${id}'`);
const read = async day => (await db.query('select public.daily_market_checklist($1) as result',[day])).rows[0].result;
const save = async (day, revision, items, comment, imagePath = null) => (await db.query(
  'select public.daily_market_checklist($1,$2,$3::jsonb,$4,$5) as result',
  [day, revision, JSON.stringify(items), comment, imagePath]
)).rows[0].result;
const photoPath = `${owner}/${firstDay}/20000000-0000-4000-8000-000000000001.png`;
const itemPhotoPath = `${owner}/${firstDay}/20000000-0000-4000-8000-000000000002.png`;

try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    insert into auth.users values ('${owner}'), ('${other}');
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select,insert,delete on storage.objects to authenticated;
    create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;
    create schema test; create table test.clock(value timestamptz);
    insert into test.clock values ('2026-12-02T14:59:59Z');
    create function test.now() returns timestamptz language sql as $$select value from test.clock$$;
    grant usage on schema test to authenticated;
    grant select on test.clock to authenticated;`);
  const sql = (await readFile(new URL('../supabase/daily-market-checklist.sql', import.meta.url),'utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g, 'test.now()');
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
  const {image_paths:emptyPaths,...legacyFirst} = initial.items[0];
  const edited = [{...legacyFirst, checked:true, note:'항목별 코멘트',image_path:itemPhotoPath}, ...initial.items.slice(2), {
    id:'10000000-0000-4000-8000-000000000001', title:'  추가 항목  ', checked:false
  }];
  await assert.rejects(save(firstDay,0,edited,'오늘 코멘트',photoPath),/INVALID_CHECKLIST_IMAGE/);
  await db.query("insert into storage.objects values ('market-checklist-images',$1)",[photoPath]);
  await assert.rejects(save(firstDay,0,edited,'오늘 코멘트',photoPath),/INVALID_CHECKLIST_IMAGE/);
  await db.query("insert into storage.objects values ('market-checklist-images',$1)",[itemPhotoPath]);
  const snapshot = await save(firstDay,0,edited,'오늘 코멘트',photoPath);
  assert.equal(snapshot.image_path,photoPath);
  assert.deepEqual(snapshot.items[0].image_paths,[itemPhotoPath]);
  assert.equal(snapshot.items.at(-1).title,'추가 항목');
  assert.deepEqual(await read(firstDay),snapshot);
  const oldClientItems = snapshot.items.map(({id,title,checked}) => ({id,title,checked}));
  const oldClientSave = await save(firstDay,snapshot.revision,oldClientItems,snapshot.comment);
  assert.equal(oldClientSave.items[0].note,'항목별 코멘트','an older client omitting notes does not erase them');
  assert.equal(oldClientSave.image_path,photoPath,'an older client omitting attachments preserves them');
  assert.equal(oldClientSave.items[0].image_path,itemPhotoPath);
  assert.deepEqual(oldClientSave.items[0].image_paths,[itemPhotoPath]);
  await assert.rejects(save(firstDay,oldClientSave.revision,[
    {...edited[0],image_paths:Array(4).fill(itemPhotoPath)}
  ],''),/INVALID_CHECKLIST_IMAGE/);
  await assert.rejects(save(firstDay,oldClientSave.revision,[
    {...edited[0],image_paths:[itemPhotoPath,itemPhotoPath]}
  ],''),/INVALID_CHECKLIST_IMAGE/);
  await assert.rejects(save(firstDay,0,initial.items,''),/CHECKLIST_CHANGED/);
  await assert.rejects(db.query('select * from public.daily_market_checklists'), error => error.code === '42501');
  await account(other);
  assert.deepEqual(await read(firstDay),initial,'another account starts with the default template');
  assert.equal((await db.query('select name from storage.objects')).rows.length,0);
  await assert.rejects(save(firstDay,0,initial.items,'',photoPath),/INVALID_CHECKLIST_IMAGE/);
  await assert.rejects(save(firstDay,0,[{...initial.items[0],image_paths:[itemPhotoPath]}],''),/INVALID_CHECKLIST_IMAGE/);
  await assert.rejects(db.query("insert into storage.objects values ('market-checklist-images',$1)",[`${owner}/${firstDay}/30000000-0000-4000-8000-000000000001.png`]), error => error.code === '42501');
  await db.exec("reset role; update test.clock set value='2026-12-02T15:00:00Z'");
  await account(owner);
  const rollover = await read(nextDay);
  assert.equal(rollover.today,nextDay);
  assert.deepEqual(rollover.items,snapshot.items.map(item => ({...item, checked:false, note:'', image_path:null,image_paths:[]})));
  assert.equal(rollover.comment,'');
  assert.equal(rollover.image_path,null);
  const yesterday = await read(firstDay);
  assert.equal(yesterday.comment,'오늘 코멘트');
  assert.equal(yesterday.items[0].checked,true);
  assert.equal(yesterday.items[0].note,'항목별 코멘트');
  assert.equal(yesterday.items[0].image_path,itemPhotoPath);
  assert.equal(yesterday.image_path,photoPath);
  assert.equal((await db.query('delete from storage.objects where name=$1 returning name',[photoPath])).rows.length,0,'historical photos cannot be removed by a storage request');
  await assert.rejects(save(firstDay,1,[],''),/DAY_CHANGED/);
  await save(nextDay,0,[],'빈 목록');
  await db.exec("reset role; update test.clock set value='2026-12-05T00:00:00Z'");
  await db.exec(sql);
  await account(owner);
  assert.deepEqual((await read('2026-12-05')).items,[],'a deliberately empty template stays empty after skipped days and redeployment');
  await db.exec('reset role; set role anon');
  await assert.rejects(read(firstDay), error => error.code === '42501');
  await db.exec(`reset role; insert into public.notebook_routines values ('${other}',array['아침 루틴'],array['오후 루틴'])`);
  await account(owner);
  assert.equal((await read('2026-12-05')).routine,null);
  await assert.rejects(db.query('select * from public.notebook_routines'),error=>error.code==='42501');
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
    const uploaded = new Map();
    window.inspectFile = inspectFile;
    window.realmClient = {
      auth:{getSession:async() => ({data:{session:{user:{id:other}}}}),onAuthStateChange:callback => { authChanged = callback; }},
      rpc: async (name, args) => {
        assert.equal(name,'daily_market_checklist');
        try {
          return {data:args.p_revision === undefined ? await read(args.p_day) : await save(args.p_day,args.p_revision,args.p_items,args.p_comment,args.p_image_path)};
        } catch (error) { return {error}; }
      },
      storage:{from:() => ({
        upload:async(path,file) => {
          await db.query("insert into storage.objects values ('market-checklist-images',$1)",[path]);
          uploaded.set(path,file);
          return {data:{path}};
        },
        download:async path => ({data:uploaded.get(path)}),
        remove:async paths => {
          for (const path of paths) {
            await db.query('delete from storage.objects where name=$1',[path]);
            uploaded.delete(path);
          }
          return {data:[]};
        }
      })}
    };
    window.document.body.classList.remove('session-checking');
    window.document.body.dataset.view = 'calendar';
    const script = await readFile(new URL('../market-checklist.js', import.meta.url),'utf8');
    window.eval(script.replace(/^import[^\n]*\n/, 'const inspectFile = window.inspectFile;\n'));
    assert.equal($('market-checklist').hidden,true);
    $('schedule-notebook').hidden = false;
    window.document.body.dataset.scheduleMode = 'notebook';
    await until(() => $('market-checklist-count').textContent === '0 / 8');
    assert.equal($('market-checklist-morning').textContent,'아침 루틴');
    assert.equal($('market-checklist-afternoon').textContent,'오후 루틴');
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
    const png = new window.File([new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW5oAAAAASUVORK5CYII=','base64'))], 'clipboard.png', {type:'image/png'});
    const pasteInto = target => {
      const event = new window.Event('paste',{cancelable:true});
      Object.defineProperty(event,'clipboardData',{value:{files:[png]}});
      target.dispatchEvent(event);
      return event;
    };
    const row = () => $('market-checklist-items').children[1];
    const photos = root => root.querySelectorAll('.market-checklist-image-trigger:not([hidden])');
    const viewer = $('market-checklist-photo-viewer');
    const original = $('market-checklist-photo-original');
    assert.equal(pasteInto($('market-checklist-note')).defaultPrevented,false,'overall comment no longer offers new attachments');
    row().querySelector('[data-edit-item-note]').click();
    const paste = pasteInto(row().querySelector('textarea'));
    pasteInto(row().querySelector('textarea'));
    pasteInto(row().querySelector('textarea'));
    pasteInto(row().querySelector('textarea'));
    await until(() => row().textContent.includes('최대 3장'));
    assert.equal(photos(row()).length,3);
    assert.equal(paste.defaultPrevented,true);
    assert.equal(uploaded.size,0,'paste previews without uploading until saving');
    const draftPhoto = photos(row())[1];
    draftPhoto.click();
    assert.equal(viewer.open,true);
    assert.equal(original.src,draftPhoto.querySelector('img').src,'the viewer uses the clicked original photo');
    $('market-checklist-photo-size').click();
    assert.ok($('market-checklist-photo-viewport').classList.contains('original-size'));
    $('market-checklist-photo-close').click();
    assert.equal(viewer.open,false);
    row().querySelector('[data-save-item-note]').click();
    await until(() => photos(row()).length===3 && !row().querySelector('[data-edit-item-note]').hidden);
    const storedPaths = (await read(selected)).items[1].image_paths;
    assert.equal(storedPaths.length,3);
    assert.ok(storedPaths.every(path => uploaded.has(path)),'the inline save attaches all images to the item');
    assert.equal((await read(selected)).comment,'','the unsaved overall comment is independent');
    row().querySelector('[data-edit-item-note]').click();
    row().querySelectorAll('[aria-label$="빼기"]')[1].click();
    row().querySelector('[data-save-item-note]').click();
    await until(() => photos(row()).length===2 && !row().querySelector('[data-edit-item-note]').hidden);
    const keptPaths = [storedPaths[0],storedPaths[2]];
    assert.deepEqual((await read(selected)).items[1].image_paths,keptPaths);
    $('market-checklist-edit').click();
    $('market-checklist-items').querySelector('button').click();
    $('market-checklist-add').click();
    const newItem = $('market-checklist-items').lastElementChild.querySelector('input');
    newItem.value = '변동성';
    newItem.dispatchEvent(new window.Event('input'));
    $('market-checklist-save').click();
    await until(() => $('market-checklist-items').lastElementChild.querySelector('label span')?.textContent === '변동성');
    assert.equal((await read(selected)).comment,'관찰 메모');
    assert.deepEqual((await read(selected)).items[0].image_paths,keptPaths,'other list edits preserve attached images');
    await db.exec("reset role; update test.clock set value='2026-12-06T00:00:00Z'");
    await account(other);
    $('refresh-records').click();
    await until(() => !$('market-checklist-saved-note').hidden);
    assert.equal($('market-checklist-saved-note').textContent,'관찰 메모');
    await until(() => photos($('market-checklist-items')).length===2);
    assert.equal($('market-checklist-items').querySelector('input').disabled,true);
    assert.equal($('market-checklist-items').querySelector('.market-checklist-item-note').textContent,'이평 추이 메모');
    photos($('market-checklist-items'))[1].click();
    assert.equal(viewer.open,true,'stored photos can open even in read-only history');
    assert.equal($('market-checklist-photo-size').textContent,'원본 크기','opening another photo starts in fit mode');
    selected = '2026-12-06';
    window.dispatchEvent(new window.Event('journal-calendar-range'));
    await until(() => $('market-checklist-count').textContent === '0 / 8' && !$('market-checklist-note').disabled);
    assert.equal(viewer.open,false,'changing the notebook date closes the previous image');
    assert.equal($('market-checklist-note').value,'');
    assert.equal($('market-checklist-items').querySelector('img'),null);
    assert.ok([...$('market-checklist-items').querySelectorAll('[data-edit-item-note]')].every(button => button.textContent === '+ 코멘트'));
    authChanged('SIGNED_OUT', null);
    await until(() => $('market-checklist').hidden);
    assert.equal($('market-checklist-morning').textContent,'');
    assert.equal($('market-checklist-items').children.length,0);
  } finally { await window.happyDOM.close(); }
  console.log('PASS: daily market checklist defaults, edits, KST rollover, dated history, conflicts and access control.');
} finally { await db.close(); }
