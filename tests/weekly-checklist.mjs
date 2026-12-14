import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const {Window} = await import(process.env.DOM_MODULE || 'happy-dom');
const db = new PGlite();
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const signIn = id => db.exec(`reset role;set role authenticated;set request.jwt.claim.sub='${id}'`);
const read = async () => (await db.query('select public.weekly_research_checklist() as data')).rows[0].data;
const check = async (week,source,checked) => (await db.query(
  'select public.weekly_research_checklist($1::date,$2::text,$3::boolean) as data',[week,source,checked]
)).rows[0].data;
const win = new Window({url:'https://seungmin.xyz/test#calendar',settings:{disableCSSFileLoading:true,disableJavaScriptFileLoading:true}});
const $ = id => win.document.getElementById(id);
const week = '2026-11-30';
const waitFor = async predicate => {
  for (let n=0;n<100 && !predicate();n++) await new Promise(resolve => setTimeout(resolve,10));
  assert.ok(predicate(),'weekly list settles');
};

try {
  await db.exec(`create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    insert into auth.users values ('${owner}'),('${other}');
    create schema test;create table test.clock(value timestamptz);
    insert into test.clock values ('2026-12-06T14:59:59Z');
    create function test.now() returns timestamptz language sql as $$select value from test.clock$$;`);
  const schema = (await readFile(new URL('../supabase/weekly-research-checklist.sql',import.meta.url),'utf8')).replaceAll('clock_timestamp()','test.now()');
  await db.exec(schema);
  await signIn(owner);
  assert.equal((await read()).week_start,week);
  await check(week,'tosoha1',true);
  await check(week,'mer',true);
  await check(week,'tosoha1',false);
  await db.exec('reset role');
  await db.exec(schema);
  await signIn(owner);
  assert.deepEqual((await read()).checked,['mer']);
  await check(week,'x-citrini',true);
  await assert.rejects(check(week,'x-unknown',true),error=>error.code==='23514');
  await signIn(other);
  assert.deepEqual((await read()).checked,[]);
  await assert.rejects(db.query('select * from public.weekly_research_checks'), error=>error.code==='42501');
  await db.exec('reset role;set role anon');
  await assert.rejects(read(), error=>error.code==='42501');

  await db.exec("reset role;update test.clock set value='2026-12-06T15:00:00Z'");
  await signIn(owner);
  assert.equal((await read()).week_start,'2026-12-07');
  assert.deepEqual((await read()).checked,[]);
  await assert.rejects(check(week,'mer',false),/WEEK_CHANGED/);
  await db.exec('reset role');
  assert.equal((await db.query('select checked from weekly_research_checks where week_start=$1 and source=$2',[week,'mer'])).rows[0].checked,true);
  await signIn(owner);

  win.document.write(await readFile(new URL('../test.html',import.meta.url),'utf8'));
  const body = win.document.body;
  body.classList.remove('session-checking');
  body.dataset.view = 'calendar';
  let authChanged;
  win.realmClient = {
    auth:{getSession:async()=>({data:{session:{user:{id:owner}}}}),onAuthStateChange:cb=>{authChanged=cb;}},
    rpc:async (name,args)=>{
      assert.equal(name,'weekly_research_checklist');
      try {
        return {data:args.p_source ? await check(args.p_week_start,args.p_source,args.p_checked) : await read()};
      } catch (error) { return {error}; }
    }
  };
  win.eval(await readFile(new URL('../weekly-checklist.js',import.meta.url),'utf8'));
  assert.equal($('weekly-checklist').hidden,true);
  $('schedule-notebook').hidden = false; body.dataset.scheduleMode = 'notebook';
  await waitFor(()=>$('weekly-checklist-count').textContent==='0 / 18');
  const sources = $('weekly-checklist-sources');
  assert.deepEqual([...sources.querySelectorAll('ul')].map(list=>list.children.length),[5,7,6]);
  const xList = sources.lastElementChild;
  assert.equal(xList.previousElementSibling.textContent,'X 확인');
  assert.equal(xList.querySelectorAll('a[href^="https://x.com/"]').length,10);
  assert.equal(xList.firstElementChild.querySelectorAll('a').length,5);
  assert.ok([...sources.querySelectorAll('a')].every(link=>link.href.startsWith('https://') && link.target==='_blank'));
  const arbty = sources.querySelector('input[aria-label="ARBTY | 아비트라리 확인"]');
  arbty.click();
  await waitFor(()=>$('weekly-checklist-count').textContent==='1 / 18');
  for (const name of ['Normaltic Place', 'Asianometry (영어공부용)', 'Invest Like the Best (영어공부용)']) {
    const box = sources.querySelector(`input[aria-label="${name} 확인"]`);
    box.click();
    await waitFor(()=>!box.disabled && box.checked);
  }
  for (const box of xList.querySelectorAll('input')) {
    box.click();
    await waitFor(()=>!box.disabled && box.checked);
  }
  $('refresh-records').click();
  await waitFor(()=>$('weekly-checklist').getAttribute('aria-busy')==='false');
  assert.equal($('weekly-checklist-count').textContent,'10 / 18');
  assert.equal(sources.querySelector('input[aria-label="Semianalysis 확인"]').checked,false);
  assert.equal(xList.querySelectorAll('input:checked').length,6);
  assert.equal(arbty.checked,true);
  authChanged('SIGNED_OUT',null);
  assert.equal($('weekly-checklist').hidden,true);
  assert.equal(arbty.checked,false);
  console.log('PASS: weekly notebook groups, saved checks, exact KST Monday rollover, history and account isolation.');
} finally {
  await win.happyDOM.close();
  await db.close();
}
