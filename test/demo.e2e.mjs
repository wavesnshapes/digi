// The built digi.directory page in a real browser (Chromium through Playwright), served with the page policy from
// directory/web/_headers. Run with: npm run e2e   (in the cloud container: NODE_PATH=$(npm root -g) npm run e2e)
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {load} from './core.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const core=load();
const web=new URL('../directory/web/',import.meta.url);
const headers=Object.fromEntries(readFileSync(new URL('_headers',web),'utf8').split('\n').filter(l=>/^\s+\S+:/.test(l)).map(l=>{const i=l.indexOf(':');return [l.slice(0,i).trim().toLowerCase(),l.slice(i+1).trim()]}));
assert.ok(headers['content-security-policy'],'the page policy was read from _headers');
const TYPES={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',woff2:'font/woff2',txt:'text/plain; charset=utf-8'};
const server=createServer(async(req,res)=>{
  let p=new URL(req.url,'http://x').pathname;if(p.endsWith('/'))p+='index.html';
  try{if(p.includes('..'))throw 0;const f=await readFile(new URL('.'+p,web));res.writeHead(200,{'content-type':TYPES[p.split('.').pop()]||'application/octet-stream',...headers});res.end(f)}
  catch{res.writeHead(404,headers);res.end('not found')}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const ORIGIN='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch();
const steps=[], shots=process.env.SHOTS;
async function open(opts,hash=''){
  const ctx=await browser.newContext(opts), page=await ctx.newPage();
  const requests=[], problems=[];
  page.on('request',r=>requests.push(r.url()));
  page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')problems.push(m.text())});
  page.on('pageerror',e=>problems.push(String(e)));
  await page.goto(ORIGIN+'/'+hash);
  await page.waitForFunction(()=>document.getElementById('name').textContent.length>0);
  return {ctx,page,requests,problems};
}
const text=(page,id)=>page.locator('#'+id).textContent();
// how many pixels of a canvas are painted
const painted=(page,sel)=>page.evaluate(s=>{const c=document.querySelector(s),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i])n++;return n},sel);
try{
  // 1. a shared link opens the same digi the companions make for that seed
  {
    const d=core.makeDigi(0xbeef01), {ctx,page,requests,problems}=await open({viewport:{width:1280,height:900}},'#digi-00beef01');
    assert.equal(await text(page,'name'),d.name);
    assert.equal(await text(page,'kind'),`${['Common','Uncommon','Rare','Epic','Glitched'][d.rar]} ${d.type} type`);
    assert.equal(await text(page,'seed'),'00beef01');
    assert.equal(await text(page,'sp'),core.buildPrompt(d));
    assert.deepEqual(await page.locator('#stats dd:not(.meter)').allTextContents(),d.stats.map(String));
    assert.deepEqual((await page.locator('#moves .row span:first-child').allTextContents()).map(s=>s.slice(2)),d.moves.map(m=>m[0]));
    steps.push('#digi-00beef01 opens '+d.name+' with the stats, moves and seed prompt of makeDigi');
    // the grid on the page is the grid of the core
    const same=await page.evaluate(()=>JSON.stringify(makeDigi(0xbeef01).G.map(r=>Array.from(r))));
    assert.equal(same,JSON.stringify(d.G.map(r=>Array.from(r))));
    await page.waitForFunction(()=>/stock phrases|:/.test(document.getElementById('status').textContent),null,{timeout:8000});
    assert.ok(await painted(page,'#cv')>20000,'the digi is drawn');
    assert.ok(await page.evaluate(()=>document.fonts.check('32px DotGothic16','●ω皿')),'the bundled font loaded');
    assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.readout')).fontFamily.includes('DotGothic16')),true);
    // 2. zero requests to anywhere but its own folder
    const away=requests.filter(u=>!u.startsWith(ORIGIN+'/')&&!u.startsWith('data:'));
    assert.deepEqual(away,[],'requests to other sites');
    assert.deepEqual(requests.filter(u=>u.startsWith(ORIGIN)).map(u=>u.slice(ORIGIN.length)).sort(),['/','/demo.css','/demo.js','/digi.js','/fonts/DotGothic16-digi.woff2']);
    steps.push('5 requests, all to its own folder, none to another site');
    // 3. controls
    await page.getByRole('button',{name:'Make it talk'}).click();
    await page.waitForFunction(n=>document.getElementById('status').textContent.startsWith(n+':'),d.name);
    await page.getByLabel('Simulate a linked model').check();
    await page.waitForFunction(()=>document.getElementById('world').textContent.includes('weather is made up'));
    await page.locator('#moves .row').first().click();
    await page.waitForFunction(()=>/ uses /.test(document.getElementById('status').textContent));
    steps.push('talk, linked model simulation and playing a move work');
    await page.getByRole('button',{name:'Spawn'}).click({force:true});
    assert.equal(await page.locator('#mint').getAttribute('aria-disabled'),'true');
    assert.ok(await page.locator('#minttip').isVisible());
    assert.equal(await page.getByRole('link',{name:'Sign in'}).getAttribute('href'),'account/');
    steps.push('Spawn says Coming soon and does nothing else, Sign in links to account/');
    // concept dialog: opens, traps focus, closes on Escape, focus returns
    await page.getByRole('button',{name:'Concept'}).click();
    await page.getByRole('dialog',{name:'Concept'}).waitFor();
    for(let i=0;i<12;i++){await page.keyboard.press('Tab');assert.ok(await page.evaluate(()=>document.getElementById('concept').contains(document.activeElement)),'focus stays in the dialog')}
    if(shots)await page.screenshot({path:shots+'/demo-concept.png'});
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#concept').isHidden());
    assert.equal(await page.evaluate(()=>document.activeElement.id),'conceptbtn');
    steps.push('Concept dialog keeps focus inside and closes on Escape');
    // generate, then the hash follows and the old one is in the recents
    await page.getByRole('button',{name:/Generate another digi/}).click();
    const yes=page.getByRole('button',{name:'Yes, draw a new one'});if(await yes.isVisible())await yes.click();
    await page.waitForFunction(()=>location.hash!=='#digi-00beef01');
    const h=await page.evaluate(()=>location.hash);assert.match(h,/^#digi-[0-9a-f]{8}$/);
    assert.equal(await text(page,'name'),core.makeDigi(parseInt(h.slice(6),16)).name);
    assert.equal(await page.locator('#recent .thumb').count(),2);
    assert.equal(await text(page,'count'),'000002');
    // back through the hash
    await page.evaluate(()=>{location.hash='digi-00beef01'});
    await page.waitForFunction(n=>document.getElementById('name').textContent===n,d.name);
    steps.push('generate, recents and hash links work');
    // 4. free digis
    await page.getByLabel('free digi').check();
    await page.waitForFunction(()=>/^#free-[0-9a-f]{8}$/.test(location.hash));
    const fh=await page.evaluate(()=>location.hash), f=core.makeFreeDigi(parseInt(fh.slice(6),16));
    assert.equal(await text(page,'name'),f.name);assert.equal(await text(page,'token'),'FREE DIGI');
    assert.match(await text(page,'kind'),/, free$/);
    assert.equal(await text(page,'sp'),core.buildPrompt(f));
    assert.equal(await text(page,'rareh'),'What a free digi is built from');
    if(shots)await page.screenshot({path:shots+'/demo-free.png',fullPage:true});
    await page.getByLabel('spawned digi').check();
    await page.waitForFunction(n=>document.getElementById('name').textContent===n,d.name);
    assert.equal(await page.evaluate(()=>location.hash),'#digi-00beef01');
    steps.push('free digi switch: '+fh+' is '+f.name+', and switching back restores the spawned one');
    const saved=await page.evaluate(()=>[localStorage.getItem('digi.recent'),localStorage.getItem('digi.recent.free')].map(x=>JSON.parse(x).length));
    assert.deepEqual(saved,[2,1]);
    if(shots)await page.screenshot({path:shots+'/demo-desktop.png',fullPage:true});
    assert.deepEqual(problems,[],'console errors or policy violations');
    steps.push('no console errors and no policy violations');
    await ctx.close();
  }
  // 5. a free link opens the same free digi
  {
    const f=core.makeFreeDigi(42), {ctx,page,problems}=await open({viewport:{width:1280,height:900}},'#free-0000002a');
    assert.equal(await text(page,'name'),f.name);assert.ok(await page.getByLabel('free digi').isChecked());
    assert.deepEqual(problems,[]);steps.push('#free-0000002a opens the free digi '+f.name);await ctx.close();
  }
  // 6. rule 10: with a rare digi at rest, nothing is painted outside the sprite, and the page has no overlay
  {
    const {ctx,page}=await open({viewport:{width:1280,height:900},reducedMotion:'reduce'},'#digi-00beef01');
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.readout,.stage,.bezel')].some(e=>getComputedStyle(e,'::before').content!=='none'||getComputedStyle(e,'::after').content!=='none'||getComputedStyle(e).backgroundImage!=='none')),false,'no overlay on the panel');
    // the still sprite drawn with screen effects differs from the clean one only inside the screen
    const out=await page.evaluate(()=>{const d=makeDigi(0xbeef01),mk=ab=>{const c=document.createElement('canvas');c.width=c.height=480;paint(c.getContext('2d'),d,{cell:20,ox:0,oy:0,ab});return c.getContext('2d').getImageData(0,0,480,480).data};
      const a=mk(0),b=mk(3),s=d.scr;let outside=0,inside=0;
      for(let y=0;y<480;y++)for(let x=0;x<480;x++){const i=(y*480+x)*4;if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2]||a[i+3]!==b[i+3]){const cx=Math.floor(x/20),cy=Math.floor(y/20);if(cx>=s.x0&&cx<=s.x1&&cy>=s.y0&&cy<=s.y1)inside++;else outside++}}
      return {outside,inside}});
    assert.equal(out.outside,0,'screen effects reach outside the screen');assert.ok(out.inside>500);
    steps.push('screen effects change '+out.inside+' pixels inside the screen and 0 outside it');
    // reduced motion: no reveal, no bobbing, no CSS animation
    assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.cur')).animationName),'none');
    const grab=()=>page.evaluate(()=>document.getElementById('cv').toDataURL());
    await page.waitForTimeout(600);const a=await grab();await page.waitForTimeout(900);const b=await grab();
    assert.equal(a,b,'the digi holds still with reduced motion');
    steps.push('reduced motion: the canvas holds still and CSS animation is off');
    await ctx.close();
  }
  // 7. phone width: nothing wider than the screen, every control big enough to tap
  {
    const {ctx,page,problems}=await open({viewport:{width:375,height:740},deviceScaleFactor:2,hasTouch:true,isMobile:true},'#digi-00beef01');
    const m=await page.evaluate(()=>({sw:document.documentElement.scrollWidth,iw:innerWidth,small:[...document.querySelectorAll('.tools button,.tools a,.tools label')].filter(e=>e.getBoundingClientRect().height<44).map(e=>e.textContent.trim())}));
    assert.ok(m.sw<=m.iw,'the page scrolls sideways at 375px: '+m.sw);
    assert.deepEqual(m.small,[],'controls under 44px tall');
    if(shots)await page.screenshot({path:shots+'/demo-phone.png',fullPage:true});
    assert.deepEqual(problems,[]);steps.push('375px wide: no sideways scroll, controls at least 44px tall');await ctx.close();
  }
  // 8. keyboard only: every control is reachable and shows a name
  {
    const {ctx,page}=await open({viewport:{width:1280,height:900}},'#digi-00beef01');
    const seen=[];for(let i=0;i<14;i++){await page.keyboard.press('Tab');seen.push(await page.evaluate(()=>{const e=document.activeElement;return e.id||e.className}))}
    for(const id of ['gen','talk','link','tierS','conceptbtn','mint','signin'])assert.ok(seen.includes(id),'Tab reaches '+id+': '+seen.join(' '));
    const unnamed=await page.evaluate(()=>[...document.querySelectorAll('button,a,input,canvas[role],[role=dialog],[tabindex]')].filter(e=>!(e.getAttribute('aria-label')||e.getAttribute('aria-labelledby')||e.textContent.trim()||(e.labels&&e.labels.length)||e.closest('[aria-hidden=true]'))).map(e=>e.outerHTML.slice(0,80)));
    assert.deepEqual(unnamed,[],'controls with no name');
    steps.push('keyboard reaches every control, and every control has a name');await ctx.close();
  }
  for(const s of steps)console.log('ok  '+s);
  console.log('demo e2e passed: '+steps.length+' steps');
}finally{await browser.close();server.close()}
