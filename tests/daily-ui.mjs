import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseAvatar,validAvatar,DEFAULT_PROMPT} from '../avatar.js';
import {validProfile} from '../profile.js';
const {Window}=await import(process.env.DOM_MODULE || 'happy-dom');
const owner={id:'owner',user_metadata:{realm_profile:{version:1,name:'Fixture',age:30,gender:'unspecified',mbti:'',blood:''},realm_avatar:parseAvatar(DEFAULT_PROMPT)}};
const seed=()=>({day:'2026-09-12',server_now:'2026-09-12T14:00:00Z',ends_at:'2026-09-12T15:00:00Z',revision:0,level:1,awarded:false,reward_policy:'kst_midnight',period_policy:'kst_noon',tasks:[]});
const clone=value=>JSON.parse(JSON.stringify(value));
async function until(test){for(let i=0;i<500;i++){if(test())return;await new Promise(r=>setTimeout(r,2));}assert.ok(test(),'UI settles');}
async function setup({page='test.html',view='calendar',saved=seed(),initial=owner,deferred=false}={}) {
  const w=new Window({url:'http://localhost/'+page+'#'+view,settings:{disableCSSFileLoading:true,disableJavaScriptFileLoading:true}});
  w.document.write(await readFile(new URL('../'+page,import.meta.url),'utf8'));w.document.body.classList.remove('session-checking');
  const setView=value=>{w.document.body.dataset.view=value;w.document.querySelectorAll('.view').forEach(n=>{n.hidden=n.id!==value;});w.dispatchEvent(new w.CustomEvent('journal-view',{detail:value}));};
  if(page==='test.html')setView(view);
  let callback,fail=false,pending=null,rpcs=0;
  w.confirm=()=>true;w.lucide={createIcons(){}};w.testDaily={validAvatar,validProfile};
  w.realmClient={auth:{onAuthStateChange(cb){callback=cb;},async getSession(){return {data:{session:initial?{user:initial}:null}};}},async rpc(name,args){
    rpcs++;if(deferred)return new Promise(resolve=>{pending=resolve;});
    if(fail)return {error:{message:'network failed'}};
    if(name==='daily_plan_state')return {data:clone(saved)};
    if(args.p_day!==saved.day)return {error:{message:'DAY_CHANGED'}};
    if(name==='daily_check_carried_task') {
      const task=saved.carried_tasks.find(t=>t.id===args.p_task_id&&t.day===args.p_task_day);
      assert.equal(args.p_updated_at,task.updated_at);
      task.completed=args.p_completed;
      return {data:clone(saved)};
    }
    if(args.p_revision!==saved.revision)return {error:{message:'PLAN_CHANGED'}};
    if(args.p_action==='save')saved.tasks=args.p_tasks.map(t=>{
      const old=saved.tasks.find(task=>task.id===t.id);
      return {...old,...t,completed:Boolean(old?.title===t.title&&old.completed)};
    });
    if(args.p_action==='check')saved.tasks.find(t=>t.id===args.p_task_id).completed=args.p_completed;
    saved.revision++;return {data:clone(saved)};
  }};
  const source=await readFile(new URL('../'+(page==='test.html'?'daily.js':'player-level.js'),import.meta.url),'utf8');
  if(page==='test.html')w.eval((await readFile(new URL('../daily-history.js',import.meta.url),'utf8')).replace('export function createDailyHistory','window.createDailyHistory = function'));
  w.eval('(()=>{const {validAvatar,validProfile}=window.testDaily;const createDailyHistory=window.createDailyHistory;\n'+source.replace(/^import[^\n]+\n/gm,'')+'\n})()');
  return {w,$:id=>w.document.getElementById(id),saved,setView,rpcs:()=>rpcs,setFail:v=>{fail=v;},hasPending:()=>!!pending,
    resolve:value=>pending({data:clone(value)}),account(next){callback(next?'SIGNED_IN':'SIGNED_OUT',next?{user:next}:null);}};
}
let app=await setup();
try {
  const {w,$,saved}=app;await until(()=>!$('daily-panel').hidden&&!$('daily-save').disabled);
  assert.equal($('daily-panel').tagName,'ASIDE');assert.equal($('daily-dialog'),null);assert.equal($('daily-close'),null);assert.equal($('daily-open'),null);
  assert.equal($('daily-panel').closest('#calendar'),$('calendar'));
  assert.notEqual(w.document.activeElement,$('daily-inputs').querySelector('input'),'loading the panel does not steal focus');
  const type=(input,value)=>{input.value=value;input.dispatchEvent(new w.Event('input'));};
  const inputs = () => [...$('daily-inputs').querySelectorAll('input')];
  type(inputs()[0],'읽기');
  $('daily-add').click();
  assert.equal(w.document.activeElement,inputs()[0]);
  assert.deepEqual(inputs().map(input=>input.value),['','읽기']);
  type(inputs()[0],'<b>운동</b>');
  $('daily-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await until(()=>saved.tasks.length===2&&!$('daily-edit').disabled);
  assert.equal($('daily-groups').querySelector('b'),null);assert.equal($('daily-groups').querySelector('span').textContent,'<b>운동</b>');
  $('daily-groups').querySelector('input').click();await until(()=>saved.revision===2&&!$('daily-edit').disabled);
  assert.equal($('daily-list').querySelectorAll('[data-task-check]').length,1);
  assert.equal($('daily-completed-list').children.length,1);
  assert.equal($('daily-completed').open,true);
  $('daily-list').querySelector('input').click();await until(()=>saved.revision===3&&!$('daily-edit').disabled);
  assert.equal($('daily-status').textContent,'','completing every task adds no extra status copy');
  assert.equal(saved.level,1);assert.equal($('daily-panel').hidden,false);assert.equal($('daily-finish'),null);
  assert.ok([...$('daily-groups').querySelectorAll('input')].every(n=>!n.disabled),'completed checks remain reversible');
  assert.equal($('daily-list').querySelectorAll('[data-task-check]').length,0);
  assert.equal($('daily-empty').hidden,false);
  $('daily-completed-list').lastElementChild.querySelector('input').click();await until(()=>saved.revision===4&&!$('daily-edit').disabled);
  assert.equal(saved.tasks[1].completed,false);assert.equal($('daily-status').textContent,'');
  assert.equal(saved.tasks[0].note,'','blank optional notes do not block completion');
  $('daily-edit').click();assert.equal($('daily-form').hidden,false);$('daily-cancel').click();assert.equal($('daily-panel').hidden,false);
  w.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape'}));assert.equal($('daily-panel').hidden,false,'Escape cannot dismiss the persistent panel');
  app.setView('library');assert.equal($('daily-panel').hidden,true);
  app.setView('workout');assert.equal($('daily-panel').hidden,true);
  app.setView('connections');assert.equal($('daily-panel').hidden,true);
  app.setView('calendar');await until(()=>!$('daily-panel').hidden&&!$('daily-edit').disabled);
  saved.day='2026-09-13';saved.server_now='2026-09-12T15:00:01Z';saved.ends_at='2026-09-13T15:00:00Z';saved.tasks=[];saved.revision=0;saved.level=2;
  $('refresh-records').click();await until(()=>$('daily-date').textContent.includes('13일')&&!$('daily-save').disabled);
  assert.equal($('daily-panel').hidden,false);assert.equal(w.document.querySelector('[data-player-level]').textContent,'LV. 2');
  assert.equal($('daily-status').textContent,'LV. 2 · 레벨 +1','actual level gains still announce after midnight');
  app.account(null);await until(()=>$('daily-panel').hidden);assert.equal($('daily-list').querySelectorAll('[data-task-check]').length,0);
} finally {await app.w.happyDOM.close();}
app=await setup({saved:{...seed(),revision:1,tasks:[{id:'a',title:'자료 읽기',completed:true,note:''},{id:'b',title:'운동',period:'am',note:'기존 메모',completed:false}]}});try {
  const {w,$,saved}=app;await until(()=>!$('daily-edit').disabled);
  const otherTask=clone(saved.tasks[1]);
  const inline=()=>$('daily-groups').querySelector('.daily-inline-note');
  const submit=()=>inline().dispatchEvent(new w.Event('submit',{cancelable:true}));
  $('daily-groups').querySelector('[data-task-note="a"]').click();
  let note=inline().querySelector('textarea');
  assert.equal($('daily-form').hidden,true,'adding a note leaves the bulk editor closed');
  assert.equal($('daily-groups').querySelectorAll('textarea').length,1);
  assert.equal($('daily-groups').querySelector('[data-task-check="b"]').disabled,false);
  assert.equal(w.document.activeElement,note,'task note button focuses its optional note field');
  assert.equal(note.required,false);
  note.value='  <b>2장까지</b>\n핵심 내용 정리  ';note.dispatchEvent(new w.Event('input'));
  submit();await until(()=>!inline()&&!$('daily-edit').disabled);
  assert.equal(saved.tasks[0].note,'<b>2장까지</b>\n핵심 내용 정리');
  assert.equal(saved.tasks[0].completed,true,'notes-only edits preserve a completed task');
  assert.deepEqual(saved.tasks[1],otherTask,'unrelated title, note and period stay intact');
  assert.equal($('daily-completed-list').querySelector('.daily-task-note').textContent,saved.tasks[0].note);
  assert.equal($('daily-groups').querySelector('b'),null,'notes are plain text, not HTML');
  $('refresh-records').click();await until(()=>!$('daily-edit').disabled);
  assert.equal($('daily-completed-list').querySelector('.daily-task-note').textContent,saved.tasks[0].note,'notes survive refresh');
  $('daily-groups').querySelector('[data-task-check="b"]').click();await until(()=>saved.tasks[1].completed&&!$('daily-edit').disabled);
  assert.equal($('daily-progress').textContent,'2 / 2');
  $('daily-groups').querySelector('[data-task-note="a"]').click();note=inline().querySelector('textarea');
  note.value='가'.repeat(2001);note.dispatchEvent(new w.Event('input'));
  const before=app.rpcs();submit();
  assert.match($('daily-error').textContent,/2,000/);assert.equal(app.rpcs(),before);
  note.value='저장 실패해도 남을 메모';note.dispatchEvent(new w.Event('input'));app.setFail(true);
  submit();await until(()=>!$('daily-retry').disabled&&!$('daily-retry').hidden);
  assert.equal(inline().querySelector('textarea').value,'저장 실패해도 남을 메모');
  app.setFail(false);$('daily-retry').click();await until(()=>!$('daily-edit').disabled);
  $('daily-groups').querySelector('[data-task-note="a"]').click();note=inline().querySelector('textarea');
  note.value='   ';note.dispatchEvent(new w.Event('input'));
  submit();await until(()=>!inline()&&!$('daily-edit').disabled);
  assert.equal(saved.tasks[0].note,'');assert.equal(saved.tasks[0].completed,true);
  assert.deepEqual([...$('daily-groups').querySelectorAll('.daily-task-note')].map(element=>element.textContent),['기존 메모']);
  $('daily-groups').querySelector('[data-task-note="a"]').click();
  note=inline().querySelector('textarea');note.value='저장 안 할 메모';note.dispatchEvent(new w.Event('input'));
  inline().querySelector('button[type=button]').click();
  assert.equal(inline(),null);assert.equal(saved.tasks[0].note,'');
  $('daily-groups').querySelector('[data-task-note="a"]').click();
  app.account(null);await until(()=>$('daily-panel').hidden);
  assert.equal(inline(),null,'sign-out clears note drafts');
} finally {await app.w.happyDOM.close();}
app=await setup({saved:{...seed(),revision:1,tasks:[
  {id:'a',title:'첫 번째',completed:false,note:'메모 유지'},
  {id:'b',title:'두 번째',completed:true},
  {id:'c',title:'세 번째',completed:false}
]}});try {
  const {w,$}=app;await until(()=>!$('daily-edit').disabled);
  const ids=id=>[...$(id).querySelectorAll('[data-task-check]')].map(node=>node.dataset.taskCheck);
  assert.deepEqual(ids('daily-list'),['a','c']);assert.deepEqual(ids('daily-completed-list'),['b']);
  $('daily-completed').open=false;
  const check=$('daily-list').querySelector('input');check.click();
  assert.deepEqual(ids('daily-list'),['a','c'],'checked row stays briefly before moving');
  assert.equal(check.closest('li').dataset.completed,'true');
  assert.equal(check.disabled,true,'prevent a second click during the move');
  await until(()=>!$('daily-edit').disabled);
  assert.deepEqual(ids('daily-list'),['c']);assert.deepEqual(ids('daily-completed-list'),['a','b']);
  assert.equal($('daily-completed').open,false,'a collapsed completed group stays collapsed');
  assert.equal(w.document.activeElement.dataset.taskCheck,'c','focus continues to the next remaining task');
  assert.equal($('daily-completed-list').querySelector('.daily-task-note').textContent,'메모 유지');
  $('daily-completed').open=true;
  $('daily-completed-list').querySelector('input').click();await until(()=>!$('daily-edit').disabled);
  assert.deepEqual(ids('daily-list'),['a','c'],'unchecking restores the original position');
  app.setFail(true);$('daily-list').querySelector('input').click();await until(()=>!$('daily-retry').hidden);
  assert.deepEqual(ids('daily-list'),['a','c'],'failed saves do not move tasks');
  assert.equal($('daily-list').querySelector('input').checked,false);
  app.account(null);await until(()=>$('daily-panel').hidden);
  assert.deepEqual(ids('daily-completed-list'),[],'sign-out also clears completed tasks');
} finally {await app.w.happyDOM.close();}
app=await setup({saved:{...seed(),tasks:[{id:'complete',title:'Done',completed:true}]}});try {
  await until(()=>!app.$('daily-panel').hidden&&!app.$('daily-edit').disabled);
  assert.equal(app.$('daily-status').textContent,'','a completed plan reloads without pending copy');
  assert.equal(app.$('daily-groups').querySelector('input').checked,true);
} finally {await app.w.happyDOM.close();}
app=await setup({saved:{...seed(),revision:1,tasks:[{id:'a',title:'A',completed:true},{id:'b',title:'B',completed:false}]}});try {
  const {w,$,saved}=app;await until(()=>!$('daily-edit').disabled);
  $('daily-edit').click();
  $('daily-inputs').querySelector('button').click();$('daily-inputs').querySelector('button').click();
  assert.equal($('daily-inputs').children.length,0);assert.equal(w.document.activeElement,$('daily-add'));
  assert.equal($('daily-form').checkValidity(),true,'zero rows can be submitted');
  $('daily-form').dispatchEvent(new w.Event('submit',{cancelable:true}));
  await until(()=>saved.tasks.length===0&&!$('daily-save').disabled);
  assert.equal($('daily-progress').textContent,'0 / 0');assert.equal($('daily-limit').textContent,'0 / 20');
  assert.equal(saved.level,1);assert.equal($('daily-error').textContent,'');
  $('refresh-records').click();await until(()=>!$('daily-save').disabled);
  assert.equal($('daily-inputs').children.length,0,'empty list remains empty after refresh');
  $('daily-add').click();const input=$('daily-inputs').querySelector('input');
  input.value='New';input.dispatchEvent(new w.Event('input'));
  $('daily-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await until(()=>saved.tasks.length===1&&!$('daily-edit').disabled);
  $('daily-edit').click();const cleared=$('daily-inputs').querySelector('input');cleared.value='   ';cleared.dispatchEvent(new w.Event('input'));
  assert.equal($('daily-form').checkValidity(),true,'erasing the final title can also clear the list');
  $('daily-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await until(()=>saved.tasks.length===0&&!$('daily-save').disabled);
} finally {await app.w.happyDOM.close();}
for(const view of ['workout','library','connections']) {
  app=await setup({view});try {
    await new Promise(r=>setTimeout(r,15));assert.equal(app.$('daily-panel').hidden,true);assert.equal(app.rpcs(),0,'non-calendar views do not fetch daily tasks');
    app.setView('calendar');await until(()=>!app.$('daily-save').disabled);assert.equal(app.$('daily-panel').hidden,false);
  } finally {await app.w.happyDOM.close();}
}
app=await setup();try {
  const {w,$}=app;await until(()=>!$('daily-save').disabled);
  const input=$('daily-inputs').querySelector('input');input.value='작성 중';input.dispatchEvent(new w.Event('input'));
  app.setFail(true);$('daily-form').dispatchEvent(new w.Event('submit',{cancelable:true}));await until(()=>$('daily-error').textContent&&!$('daily-retry').disabled);
  assert.equal($('daily-inputs').querySelector('input').value,'작성 중');app.setView('library');app.setView('calendar');
  assert.equal($('daily-inputs').querySelector('input').value,'작성 중','view switches preserve unsaved input');
  app.setFail(false);$('daily-retry').click();await until(()=>!$('daily-save').disabled);
} finally {await app.w.happyDOM.close();}
app=await setup({deferred:true});try {
  await until(app.hasPending);app.setView('library');app.resolve(seed());await new Promise(r=>setTimeout(r,15));
  assert.equal(app.$('daily-panel').hidden,true,'late reads cannot open a panel in another dungeon');
} finally {await app.w.happyDOM.close();}
app=await setup({deferred:true});try {
  await until(app.hasPending);app.account(null);app.resolve({...seed(),tasks:[{id:'private',title:'Private',completed:true}]});
  await new Promise(r=>setTimeout(r,15));assert.equal(app.$('daily-panel').hidden,true);assert.equal(app.$('daily-list').querySelectorAll('[data-task-check]').length,0);
} finally {await app.w.happyDOM.close();}
app=await setup({page:'index.html',view:'map',saved:{...seed(),level:4}});try {
  await until(()=>app.w.document.querySelector('[data-player-level]').textContent==='LV. 4');
  assert.equal(app.$('daily-panel'),null);assert.equal(app.$('daily-dialog'),null);assert.equal(app.$('daily-open'),null);
  app.account(null);assert.equal(app.w.document.querySelector('[data-player-level]').textContent,'LV. 1');
} finally {await app.w.happyDOM.close();}
app=await setup({saved:{...seed(),reward_policy:undefined}});try {
  await until(()=>app.$('daily-error').textContent.includes('자정 정산 설정'));
  assert.equal(app.$('daily-save').disabled,true,'old instant-reward backends cannot receive new-client writes');
} finally {await app.w.happyDOM.close();}
app=await setup({saved:{...seed(),server_now:'2026-09-12T02:59:59.500Z',tasks:[
  {id:'am',title:'오전 미완료',period:'am',completed:false,note:'메모'},
  {id:'done',title:'오전 완료',period:'am',completed:true},
  {id:'pm',title:'오후 예정',period:'pm',completed:false}
]}});try {
  const {$}=app;await until(()=>!$('daily-edit').disabled);
  assert.equal($('daily-am-list').querySelectorAll('input').length,1);
  assert.equal($('daily-pm-list').querySelectorAll('input').length,1);
  await until(()=>$('daily-am-list').querySelectorAll('input').length===0);
  assert.equal($('daily-pm-list').querySelectorAll('input').length,2,'open page moves unfinished AM tasks automatically at noon');
  assert.equal($('daily-completed-list').querySelector('.daily-period-badge').textContent,'오전');
  assert.equal($('daily-pm-list').querySelector('.daily-task-note').textContent,'메모');
  $('daily-edit').click();$('daily-add').click();
  assert.equal($('daily-inputs').firstElementChild.querySelector('select').value,'pm','new tasks default to current KST period');
  const first = $('daily-inputs').querySelector('input');
  first.value='새 할 일';first.dispatchEvent(new app.w.Event('input'));
  $('daily-add').click();
  assert.equal(app.w.document.activeElement,$('daily-inputs').querySelector('input'));
  assert.deepEqual([...$('daily-inputs').querySelectorAll('input')].map(input=>input.value),['','새 할 일','오전 미완료','오전 완료','오후 예정']);
  assert.equal($('daily-inputs').children[2].querySelector('textarea').value,'메모');
}finally{await app.w.happyDOM.close();}
app=await setup({saved:{...seed(),server_now:'2026-09-12T02:59:59.500Z',tasks:[{id:'am',title:'오전',period:'am',completed:false}]}});try {
  const {w,$}=app;await until(()=>!$('daily-edit').disabled);$('daily-edit').click();
  const input=$('daily-inputs').querySelector('input');input.value='작성 중인 내용';input.dispatchEvent(new w.Event('input'));input.focus();
  await new Promise(resolve=>setTimeout(resolve,650));
  assert.equal($('daily-inputs').querySelector('input'),input,'noon does not rebuild the open editor');
  assert.equal(input.value,'작성 중인 내용');assert.equal(w.document.activeElement,input);
  $('daily-cancel').click();assert.equal($('daily-am-list').querySelectorAll('input').length,0);
  assert.equal($('daily-pm-list').querySelectorAll('input').length,1);
}finally{await app.w.happyDOM.close();}
app=await setup({saved:{...seed(),period_policy:undefined}});try {
  await until(()=>app.$('daily-error').textContent.includes('오전·오후 저장 설정'));
  assert.equal(app.$('daily-save').disabled,true,'do not silently lose periods on an old backend');
}finally{await app.w.happyDOM.close();}
app=await setup({saved:{...seed(),tasks:[{id:'a',title:'오늘 할 일',completed:false}]}});try {
  const {w,$,saved}=app;
  await until(()=>$('daily-pm-list').children.length===1&&!$('daily-edit').disabled);
  let selected=saved.day;
  w.journalCalendar={range:()=>({selected}),selectDate:day=>{selected=day;}};
  const previousDay=saved.day;
  saved.day='2026-09-13';saved.server_now='2026-09-12T15:00:00Z';saved.ends_at='2026-09-13T15:00:00Z';
  saved.carried_tasks=[{...saved.tasks[0],day:previousDay,note:'원래 메모',updated_at:'2026-09-12T14:00:00Z'}];
  saved.tasks=[];
  $('refresh-records').click();
  await until(()=>$('daily-carried-list').children.length===1&&!$('daily-edit').disabled);
  assert.equal(selected,saved.day,'an open note on today follows the KST date change');
  assert.ok($('daily-list').compareDocumentPosition($('daily-carried')) & w.Node.DOCUMENT_POSITION_FOLLOWING,
    'today’s tasks are above carryover even when the new day has no tasks yet');
  assert.equal($('daily-carried-list').querySelector('time').dateTime,previousDay);
  assert.equal($('daily-carried-list').querySelector('.daily-task-note').textContent,'원래 메모');
  $('daily-carried-list').querySelector('input').click();
  await until(()=>$('daily-completed-list').children.length===1&&!$('daily-edit').disabled);
  assert.equal($('daily-carried').hidden,true);
  $('daily-completed-list').querySelector('input').click();
  await until(()=>$('daily-carried-list').children.length===1&&!$('daily-edit').disabled);
  $('daily-edit').click();
  assert.equal($('daily-inputs').querySelector('input').value,'','carryover does not consume a new task slot');
  $('daily-cancel').click();
  assert.equal($('daily-progress').textContent,'0 / 1');
  app.account(null);
  await until(()=>$('daily-panel').hidden);
  assert.equal($('daily-carried-list').children.length,0);
}finally{await app.w.happyDOM.close();}
console.log('PASS: daily grouping, KST noon rollover, preserved drafts/notes, current-period defaults, backend guard, reversible checks and account isolation.');
