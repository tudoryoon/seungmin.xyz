import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {Window} = await import(process.env.DOM_MODULE || 'happy-dom');
const html = await readFile(new URL('../test.html', import.meta.url), 'utf8');
const source = await readFile(new URL('../workout.js', import.meta.url), 'utf8');
const journal = await readFile(new URL('../journal.js', import.meta.url), 'utf8');
const w = new Window({url:'https://seungmin.xyz/test#workout', settings:{disableCSSFileLoading:true,disableJavaScriptFileLoading:true}});
const $ = id => w.document.getElementById(id);
const pause = () => new Promise(resolve => setTimeout(resolve, 3));
async function until(check) {for (let n = 0; n < 150; n++) {if (check()) return; await pause();} assert.ok(check(), 'UI settles');}
const owner = {id:'owner',email:'owner@example.com',user_metadata:{realm_profile:{name:'Keep profile'},realm_avatar:{name:'Keep avatar'}}};
let user = owner, rows = [], fail = false;
const writes = [];
w.document.write(html); w.lucide = {createIcons(){}}; w.confirm = () => true;
w.cloudError = () => '저장 실패';
w.journalCloud = {
  user, ready:true, version:1,
  async list(){return rows.map(row => ({...row}));},
  async save(record){if (fail) throw Error('network'); writes.push(record); rows = rows.filter(row => row.id !== record.id).concat(record);},
  async remove(id){rows = rows.filter(row => row.id !== id);},
};
const submit = () => $('routine-form').dispatchEvent(new w.Event('submit',{cancelable:true}));
const check = i => $('routine-list').querySelectorAll('input')[i];
const field = i => $('routine-fields').querySelectorAll('input')[i];
try {
  w.eval(source);
  const model = w.workoutModel;
  const full = model.defaults.map(item=>item.id);
  const checks = new Map(['2026-12-27','2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02'].map(key=>[key,{checked:full}]));
  const versions = [{date:'2027-01-01',items:[{id:'new'}]}];
  const week = model.currentWeek(versions,checks,'2027-01-01');
  assert.equal(week[0].key,'2026-12-28');
  assert.equal(week[6].key,'2027-01-03');
  assert.equal(week.filter(day=>day.success).length,4);
  assert.equal(model.currentWeek([],checks,'2027-01-01').filter(day=>day.success).length,5);
  assert.equal(model.currentWeek([],checks,'2027-01-04').some(day=>day.success),false);
  assert.equal(model.dayKey(new Date('2026-09-13T15:00:00Z')), '2026-09-14');
  const today = model.dayKey(new Date());
  rows = [{id:'legacy',kind:'workout',type:'근력',title:'원래 기록',date:today,duration:20,notes:'유지'}];
  w.eval(journal);
  await until(() => $('workout-list').querySelector('.record'));
  assert.equal($('workout').hidden, false); assert.equal($('calendar').hidden, true);
  assert.equal($('workout-grid').querySelectorAll('.day').length, new Date(Number(today.slice(0,4)), Number(today.slice(5,7)), 0).getDate());

  assert.deepEqual([...$('routine-list').children].map(el=>el.textContent),['팔굽혀펴기50개','스쿼트50개','플랭크3세트','골반저근 운동']);
  $('workout-list').querySelector('[aria-label="원래 기록 수정"]').click();
  assert.equal($('record-notes').value,'유지');$('close-editor').click();
  check(0).click();await until(()=>!check(0).disabled);
  assert.equal($('routine-count').textContent,'1 / 4');
  assert.equal($('workout-week-count').textContent,'0 / 4회');
  for (const i of [1,2,3]) {check(i).click();await until(()=>!check(i).disabled);}
  assert.equal($('workout-week-count').textContent,'1 / 4회');
  assert.equal($('workout-week-days').querySelectorAll('.success').length,1);
  $('workout-previous').click();
  assert.equal($('workout-week-count').textContent,'1 / 4회');
  $('workout-today').click();
  for (const i of [3,2,1]) {check(i).click();await until(()=>!check(i).disabled);}
  assert.equal($('workout-week-count').textContent,'0 / 4회');
  check(1).click();await until(()=>!check(1).disabled);
  check(0).click();await until(()=>!check(0).disabled);
  assert.equal(check(0).checked,false);assert.equal(check(1).checked,true);
  assert.equal(rows.length,2);
  fail=true;check(1).click();await until(()=>!check(1).disabled);
  assert.equal(check(1).checked,true);assert.match($('message').textContent,/실패/);
  $('edit-routine').click();
  field(2).value='팔굽혀펴기';submit();assert.match($('routine-error').textContent,/중복/);
  field(2).value='점프 스쿼트';field(3).value='30개';submit();
  await until(()=>$('routine-error').textContent.includes('저장'));
  fail=false;
  $('add-routine').click();field(8).value='수영';field(9).value='10분';submit();
  await until(()=>!$('routine-dialog').open);
  assert.equal(check(1).checked,true);assert.match($('routine-list').textContent,/점프 스쿼트30개/);
  assert.match($('routine-list').textContent,/수영10분/);
  $('refresh-records').click();await until(()=>check(1)?.checked);
  $('workout-previous').click();assert.equal(check(1).checked,false);
  assert.match($('routine-list').textContent,/스쿼트50개/);
  $('workout-today').click();$('workout-next').click();
  assert.equal(check(1).disabled,true);assert.match($('routine-list').textContent,/점프 스쿼트30개/);
  $('workout-today').click();$('edit-routine').click();
  $('routine-fields').lastElementChild.querySelector('button').click();submit();
  await until(()=>!$('routine-dialog').open);
  assert.equal(rows.length,3);assert.equal(rows[0].notes,'유지');
  assert.equal(check(4),undefined);
  for(const record of writes)assert.match(record.id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  $('edit-routine').click();w.journalCloud.version++;rows=[];w.journalCloud.user={id:'other'};
  w.dispatchEvent(new w.Event('journal-account'));await until(()=>check(1));
  assert.equal($('routine-dialog').open,false);assert.equal(check(1).checked,false);
  assert.match($('routine-list').textContent,/스쿼트50개/);
  console.log('PASS workout checks, routine edits, history, legacy records, failure recovery, account isolation');
} finally {await w.happyDOM.close();}
