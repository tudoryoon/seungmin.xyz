import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { parseAvatar } from '../avatar.js';
import { ROAD_MAPS } from '../roads.js';
import { dailyFixture } from './daily-fixture.mjs';
const playwright = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const engine = process.env.BROWSER || 'chromium';
const sharp = (await import(process.env.SHARP_MODULE || 'sharp')).default;
const root = new URL('../', import.meta.url);
const server = createServer(async (req,res) => {
  try {
    const path = new URL(req.url,'http://local').pathname;
    const file = new URL('.' + (path === '/' ? '/index.html' : path), root);
    if (!file.href.startsWith(root.href)) throw new Error('path');
    const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.webp') ? 'image/webp' : 'text/html';
    res.setHeader('Content-Type',type);res.end(await readFile(file));
  } catch {res.writeHead(404);res.end();}
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await playwright[engine].launch({headless:true,...(engine==='chromium'?{channel:'chrome'}:{})});
const errors = [], failed = [];
const user = {id:'00000000-0000-4000-8000-000000000001',email:'map@example.com',aud:'authenticated',role:'authenticated',
  app_metadata:{provider:'email'},user_metadata:{realm_profile:{version:1,name:'승민',age:31,gender:'unspecified',mbti:'',blood:''},
    realm_avatar:parseAvatar('은빛 긴 머리에 청록색 도포를 입은 도사. 지팡이.')},created_at:'2026-09-09T15:00:00Z'};
const session = {access_token:['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({sub:user.id,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'})).toString('base64url'),'sig'].join('.'),refresh_token:'test-refresh',expires_in:3600,token_type:'bearer',user};
async function setup(viewport) {
  const context = await browser.newContext({viewport,hasTouch:viewport.width<760});
  const page = await context.newPage();
  page.on('pageerror',error => errors.push(error.message));
  page.on('response',r => { if(r.url().startsWith(base) && r.status() >= 400) failed.push(r.url()); });
  await context.route('https://rciahwtvrsysxqvjjtuu.supabase.co/**',async route => {
    const path = new URL(route.request().url()).pathname;
    let result = {},status = 200;
    if(path.endsWith('/token')) result = session;
    else if(path.endsWith('/user')) result = user;
    else if(path.endsWith('/logout')) {status=204;result=null;}
    else if(path.includes('/journal_records') || path.includes('/library_items')) result = [];
    else if(path.endsWith('/daily_plan_state')) result = {...dailyFixture(),day:'2026-12-27',level:5};
    else if(path.endsWith('/daily_rewards')) {
      const search = new URL(route.request().url()).searchParams;
      assert.equal(search.get('user_id'),'eq.'+user.id);
      assert.equal(search.get('settled_at'),'not.is.null');
      assert.equal(search.get('day'),'lt.2026-12-27');
      result = ['2026-12-16','2026-12-21','2026-12-24','2026-12-26'].map(day=>({day}));
    }
    await route.fulfill({status,contentType:'application/json',body:status===204?'':JSON.stringify(result)});
  });
  await page.goto(base + '/index.html#map');
  await page.locator('#auth').waitFor({state:'visible'});
  assert.equal(await page.locator('#map').isVisible(),false,'signed-out accounts cannot see map');
  await page.locator('#password').fill('test-password');
  await page.locator('#auth-submit').click();await page.locator('#map').waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('.dungeon-art img').complete && document.querySelector('.dungeon-art img').naturalWidth>900);
  return page;
}
async function checkLayout(page, name) {
  await page.locator('#map').evaluate(element=>Promise.all(element.getAnimations().map(animation=>animation.finished)));
  await page.waitForTimeout(400);
  await page.locator('.dungeon-art img').evaluate(async image => { await image.decode(); await new Promise(requestAnimationFrame); });
  const viewport=page.viewportSize();
  await page.locator('#level-history').waitFor({state:'visible'});
  // On narrow screens, header controls share the backdrop but not the chart content.
  const graphs=await page.locator('#level-history').evaluate(el=>{
    const range=document.createRange();
    range.selectNodeContents(el.querySelector('#level-readout'));
    return [range.getBoundingClientRect(), ...Array.from(el.querySelectorAll('.level-figure,.level-rule'),n=>n.getBoundingClientRect())].map(r=>r.toJSON());
  });
  assert.equal(await page.locator('#level-day').getAttribute('max'),'108');
  assert.equal(await page.locator('#level-y span').last().textContent(),'5');
  assert.equal(await page.locator('#level-x span').first().textContent(),'09.10');
  assert.equal(await page.locator('#level-x span').last().textContent(),'12.27');
  assert.ok((await page.locator('#level-line').getAttribute('d')).endsWith('V0 H1000'));
  assert.ok(await page.locator('.level-rule').isVisible());
  for(const selector of ['#home-link','#settings-toggle','#logout','[data-location=calendar]']){
    const box=await page.locator(selector).boundingBox();
    assert.ok(graphs.every(g=>g.right<=box.x || box.x+box.width<=g.left || g.bottom<=box.y || box.y+box.height<=g.top),'graph fits '+name+' '+selector);
  }
  assert.equal(await page.locator('body').innerText().then(text=>/seungmin\.xyz/i.test(text)),false,'no visible domain or logo');
  assert.equal(await page.locator('.world').evaluate(element=>getComputedStyle(element).visibility),'hidden','map terrain replaces the cosmic canvas');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const nodes=page.locator('[data-location]');
  assert.equal(await nodes.count(),4);
  const boxes=await nodes.evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};}));
  for(const b of boxes){
    assert.ok(b.x>=0 && b.x+b.w<=viewport.width && b.y>=80 && b.y+b.h<=viewport.height,'node fits viewport: '+name);
    assert.ok(b.h>=44,'touch target');
  }
  for(let i=0;i<boxes.length;i++) for(let j=i+1;j<boxes.length;j++){
    const a=boxes[i],b=boxes[j];
    assert.ok(a.x+a.w<=b.x || b.x+b.w<=a.x || a.y+a.h<=b.y || b.y+b.h<=a.y,'nodes do not overlap');
  }
  const painted=await page.locator('#map-avatar').evaluate(canvas=>{
    const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    let opaque=0;for(let i=3;i<pixels.length;i+=4)if(pixels[i]>0)opaque++;return opaque;
  });
  assert.ok(painted>1000,'saved avatar rendered');
  const src=await page.locator('.dungeon-art img').evaluate(el=>el.currentSrc);
  assert.ok(src.includes(viewport.width<=viewport.height?'dungeon-tall':'dungeon-wide'));
  const screenshot = await page.screenshot({path:'/tmp/dungeon-'+name+'.png',fullPage:true});
  const stats = await sharp(screenshot).extract({left:Math.round(viewport.width*.44),top:Math.round(viewport.height*.18),width:Math.round(viewport.width*.12),height:Math.round(viewport.height*.12)}).stats();
  assert.ok(stats.channels.slice(0,3).some(channel=>channel.stdev>5),'map terrain is visibly rendered: '+name);
}
async function walkTo(page, name) {
  const portrait=await page.evaluate(()=>matchMedia('(max-aspect-ratio: 1/1)').matches);
  const map=ROAD_MAPS[portrait?'tall':'wide'];
  const bounds=await page.locator('#map').boundingBox();
  for(const [x,y] of map.routes[name].slice(1)) {
    const target={x:bounds.x+x/map.size[0]*bounds.width,y:bounds.y+y/map.size[1]*bounds.height};
    let arrived=false;
    for(let tick=0;tick<180;tick++) {
      const actor=await page.locator('#map-actor').boundingBox();
      const dx=target.x-actor.x-actor.width/2,dy=target.y-actor.y-actor.height*.85;
      if(Math.hypot(dx,dy)<14){arrived=true;break;}
      const keys=[];if(Math.abs(dx)>7)keys.push(dx>0?'ArrowRight':'ArrowLeft');if(Math.abs(dy)>7)keys.push(dy>0?'ArrowDown':'ArrowUp');
      for(const key of keys)await page.keyboard.down(key);
      await page.waitForTimeout(24);
      for(const key of keys)await page.keyboard.up(key);
    }
    assert.ok(arrived,'keyboard reaches waypoint');
  }
  assert.equal(await page.locator('.dungeon-node.nearby').getAttribute('data-location'),name);
  await page.keyboard.press('Enter');
}
async function motionSetting(page,checked){
  await page.locator('#settings-toggle').click();
  await page.locator('#motion').setChecked(checked);
  await page.keyboard.press('Escape');
}
try {
  const page=await setup({width:1440,height:900});
  await checkLayout(page,'desktop');
  const slider=page.locator('#level-day');
  assert.equal(await page.locator('#level-readout').textContent(),'2026.12.27LV. 5+1');
  await slider.focus();
  await page.keyboard.press('Home');
  assert.equal(await page.locator('#level-readout').textContent(),'2026.09.10LV. 1');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.locator('#level-readout').textContent(),'2026.12.26LV. 4');
  await page.keyboard.press('End');
  await slider.blur();
  const marker=await page.locator('[data-location=calendar]').boundingBox();
  await page.mouse.click(marker.x+marker.width/2,marker.y+marker.height/2);
  assert.equal(await page.locator('#map').isVisible(),true,'clicking a dungeon cannot enter');
  await walkTo(page,'calendar');
  await page.locator('#calendar').waitFor({state:'visible'});
  assert.equal(new URL(page.url()).hash,'#calendar');
  await page.locator('.map-return[href="index.html#map"]').click();await page.locator('#map').waitFor({state:'visible'});
  assert.equal(await page.locator('#map').getAttribute('aria-busy'),null);
  await motionSetting(page,false);
  await page.locator('#map-wind').waitFor({state:'hidden'});
  assert.equal(await page.locator('#portal').isVisible(),false,'map keeps the background scene hidden');
  await walkTo(page,'workout');
  await page.locator('#workout').waitFor({state:'visible'});
  assert.equal(await page.locator('body').getAttribute('data-view'),'workout');
  assert.equal(await page.locator('nav[aria-label="기록 메뉴"]').count(),0);
  await page.locator('#edit-routine').click();await page.locator('#routine-dialog').waitFor({state:'visible'});
  await page.locator('#close-routine').click();
  await page.locator('.map-return[href="index.html#map"]').click();await page.locator('#map').waitFor({state:'visible'});
  await walkTo(page,'library');await page.locator('#library').waitFor({state:'visible'});
  assert.equal(await page.locator('#library').getByRole('heading',{name:'자료 정리'}).count(),1);
  assert.equal(await page.locator('#calendar').isVisible(),false);
  assert.equal(await page.locator('.settings-tab').isVisible(),false);
  await page.reload();await page.locator('#library').waitFor({state:'visible'});
  await page.goto(base+'/test.html#projects');await page.locator('#library').waitFor({state:'visible'});
  assert.equal(new URL(page.url()).hash,'#library');
  await page.locator('.map-return[href="index.html#map"]').click();await page.locator('#map').waitFor({state:'visible'});
  await page.locator('#map-character').click();await page.locator('#complete').waitFor({state:'visible'});
  await page.locator('#open-map').click();await page.locator('#map').waitFor({state:'visible'});
  await motionSetting(page,true);
  await page.keyboard.down('ArrowRight');
  await page.locator('#logout').click();await page.locator('#auth').waitFor({state:'visible'});
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(750);
  assert.ok(page.url().includes('index.html'),'logout stops map movement');
  assert.equal(await page.locator('#map-name').textContent(),'');
  assert.equal(await page.locator('#level-readout').textContent(),'');
  const mobile=await setup({width:390,height:844});
  await checkLayout(mobile,'mobile');
  await mobile.locator('#level-day').tap();
  assert.equal(await mobile.locator('#level-readout').textContent(),'2026.11.03LV. 1');
  for (const [name,viewport] of [
    ['small-mobile',{width:320,height:740}],['tablet',{width:1024,height:1366}],
    ['wide',{width:2560,height:1080}],['short-desktop',{width:1280,height:720}]
  ]) {await mobile.setViewportSize(viewport);await mobile.waitForTimeout(200);await checkLayout(mobile,name);}
  await mobile.setViewportSize({width:390,height:844});
  await motionSetting(mobile,false);
  await mobile.getByRole('link',{name:'자료 정리 입장',exact:true}).click();await mobile.locator('#library').waitFor({state:'visible'});
  await mobile.locator('.map-return[href="index.html#map"]').click();await mobile.locator('#map').waitFor({state:'visible'});
  assert.deepEqual(errors,[]);
  assert.deepEqual(failed,[]);
  console.log('PASS: 4 map destinations, desktop/mobile/tablet layouts, saved avatar, desktop movement/mobile tap entrance, reduced motion, keyboard navigation, deep links, back/refresh, character access, and logout cancellation.');
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
