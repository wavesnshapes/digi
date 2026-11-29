// The app page in a real browser (Chromium through Playwright): on its own, as the Claude desktop companion is before
// Claude hands it anything, and inside a stand-in for OpenCode Desktop. Run: NODE_PATH=$(npm root -g) node test/app.e2e.mjs
// It checks the free tier and that nothing leaves the page, then signs in against the real digi.directory service code
// (directory/, needs npm ci there) and checks the spawned digi, its growth and signing out. It does not check the real
// Claude or OpenCode apps.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {writeFileSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {load,repo} from './core.mjs';
import {world} from './account-rig.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const core=load();
const browser=await chromium.launch();
let failed=0;
const check=async(name,fn)=>{try{await fn();console.log('ok   '+name)}catch(e){failed++;console.log('FAIL '+name+'\n     '+String(e&&e.message||e).split('\n')[0])}};
const watch=page=>{const out=[];page.on('request',r=>{const u=r.url();if(!u.startsWith('file:')&&!u.startsWith('data:')&&!u.startsWith('blob:'))out.push(u)});page.on('websocket',w=>out.push(w.url()));return out};

// ---- the page on its own
{
  const page=await browser.newPage({viewport:{width:900,height:900}});
  const net=watch(page), errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto('file://'+fileURLToPath(new URL('../src/app.html',import.meta.url)));
  await check('the page opens on the generator with a free digi',async()=>{
    await page.waitForSelector('#picker:not([hidden])');
    assert.equal(await page.textContent('#sToken'),'FREE DIGI');
    assert.match(await page.textContent('#sInfo'),/^Free (Common|Uncommon|Rare) .* AI stage\./);
    assert.match(await page.textContent('#seedText'),/You are a free digi[\s\S]*STAGE: AI\./);
  });
  await check('forty generated digis are all free and none is Epic or Glitched',async()=>{
    for(let i=0;i<40;i++){
      await page.click('#gen');
      if(await page.isVisible('#ask'))await page.click('#yes');
      const info=await page.textContent('#sInfo');
      assert.match(info,/^Free (Common|Uncommon|Rare) /,info);
    }
    const hist=await page.evaluate(()=>JSON.parse(localStorage.getItem('digi.companion')).hist);
    assert.ok(hist.length>=40);
    // the name on screen is the free digi of the seed on top of the history
    assert.equal(await page.textContent('#sName'),core.makeFreeDigi(hist[0]).name);
  });
  await check('it says what a spawned digi unlocks',async()=>{
    await page.click('#unlT');
    const t=await page.textContent('#unl');
    for(const l of core.UNLOCKS.lines)assert.ok(t.includes(l));
  });
  await check('kept, poked and left alone, it still floats and talks',async()=>{
    await page.click('#keep');
    await page.waitForSelector('#picker',{state:'hidden'});
    for(let i=0;i<7;i++){await page.click('#cv',{position:{x:95,y:95}});await page.waitForTimeout(120)}
    await page.waitForTimeout(1500);
    assert.ok((await page.textContent('#sr')).length>0,'it said nothing');
  });
  await check('screen effects stay inside the screen of the head',async()=>{
    // the corners of the canvas are far from the head: with nothing drawn there they stay fully see-through
    const alpha=await page.evaluate(()=>{const c=document.getElementById('cv'),x=c.getContext('2d');return [[2,2],[637,2],[2,637],[637,637]].map(p=>x.getImageData(p[0],p[1],1,1).data[3])});
    assert.deepEqual(alpha,[0,0,0,0]);
  });
  await check('nothing left the page, and nothing broke',async()=>{assert.deepEqual(net,[]);assert.deepEqual(errors,[])});
  await page.close();
}

// ---- a spawned digi on the page: the owner signs in with a code, against the real service code
{
  const {t,w,approve}=await world();
  t.node.spawn(12,w.address,3735928559);
  await t.call('POST','/admin/growth-settings',{bearer:'admin-secret',body:{agi_threshold:500,asi_threshold:500000,daily_cap:1000000,note:'test'}});
  const page=await browser.newPage({viewport:{width:900,height:900}});
  const errors=[], sent=[];page.on('pageerror',e=>errors.push(String(e)));
  const other=watch(page);
  // Claude's side of the page: a model that answers. Nothing else is handed to it
  await page.addInitScript(()=>{window.asked=[];window.claude={use:async n=>n==='sample'?async p=>{window.asked.push(p);return {text:'hello from the model'}}:null}});
  await page.route('https://digi.directory/**',async route=>{
    const r=route.request();
    sent.push({method:r.method(),url:r.url(),body:r.postData()});
    t.tick(6);
    const res=await t.app.handle(new Request(r.url(),{method:r.method(),headers:Object.assign({},r.headers(),{'cf-connecting-ip':'10.8.0.1'}),body:r.postData()||undefined}));
    await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
  });
  await page.goto('file://'+fileURLToPath(new URL('../src/app.html',import.meta.url)));
  await page.waitForSelector('#picker:not([hidden])');
  const btn=name=>page.locator('#acc button',{hasText:name});
  let code='';
  await check('signing in shows a code and the page to type it on, and never asks for a wallet',async()=>{
    await page.click('#acc summary');
    assert.match(await page.textContent('#accNote'),/Nothing is sent anywhere until you press this/);
    assert.deepEqual(sent,[]);
    await btn('Sign in with a code').click();
    await page.waitForSelector('#accCode:not([hidden])');
    const lines=(await page.textContent('#accCode')).split('\n');
    code=lines[0];assert.match(code,/^[A-Z]{4}-[A-Z]{4}$/);assert.equal(lines[1],'https://digi.directory/account/#pair');
    assert.match(await page.textContent('#accNote'),/never asks for your wallet, a signature or a key/);
    assert.equal(await page.evaluate(()=>typeof window.ethereum),'undefined');
  });
  await check('once the owner approves on digi.directory, the spawned digi is listed and floats',async()=>{
    await approve(code);
    await page.waitForFunction(()=>/#12 /.test(document.getElementById('accList').textContent),null,{timeout:30000});
    const row=await page.textContent('#accList');
    assert.ok(row.includes(core.makeDigi(3735928559).name),row);assert.match(row,/AI, 0 tokens here \(floating\)/);
    // the generator still shows free digis; kept and closed, the one that floats is the spawned one
    assert.equal(await page.textContent('#sToken'),'FREE DIGI');
    await page.click('#keep');
    await page.waitForSelector('#picker',{state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[cur.owned,cur.token,cur.stage,cur.name]),[true,'12','AI',core.makeDigi(3735928559).name]);
    const kept=await page.evaluate(()=>localStorage.getItem('digi.account'));
    assert.ok(kept.includes('dga_'));assert.ok(!kept.includes('dgd_'));
  });
  await check('its lines are counted, reported as a number, and it grows to AGI',async()=>{
    for(let i=0;i<8&&!(await page.evaluate(()=>window.asked.length));i++){
      await page.evaluate(()=>{const r=Math.random;Math.random=()=>.5;document.getElementById('cv').click();Math.random=r});
      await page.waitForTimeout(2000);
    }
    const asked=await page.evaluate(()=>window.asked);
    assert.match(asked[0],/minted as token #12/);assert.match(asked[0],/STAGE: AI\./);
    await page.evaluate(()=>acct.flush());
    await page.waitForFunction(()=>cur.stage==='AGI',null,{timeout:10000});
    const report=sent.filter(x=>x.url.endsWith('/activity')).map(x=>JSON.parse(x.body));
    assert.ok(report.length>=1);assert.deepEqual(Object.keys(report[0]).sort(),['report_id','token_id','tokens']);
    assert.ok(report[0].tokens>=500&&report[0].tokens<5000,String(report[0].tokens));
  });
  await check('everything sent went to digi.directory platform routes and held no text of the page',async()=>{
    assert.deepEqual(other.filter(u=>!u.startsWith('https://digi.directory/api/v1/platform/')),[]);
    for(const x of sent){
      const body=x.body?JSON.parse(x.body):{};
      for(const k of Object.keys(body))assert.ok(['platform','install_name','device_code','report_id','token_id','tokens','refresh_token'].includes(k),k);
      assert.ok(!String(x.body||'').includes('hello from the model'));
    }
  });
  await check('signing out brings the free digi back, and the page goes silent again',async()=>{
    await page.evaluate(()=>openPicker());
    await btn('Sign out').click();
    await page.waitForFunction(()=>/Sign in with a code/.test(document.getElementById('accRow').textContent));
    assert.equal(await page.evaluate(()=>localStorage.getItem('digi.account').includes('dga_')),false);
    await page.evaluate(()=>closePicker());
    assert.deepEqual(await page.evaluate(()=>[!!cur.owned,cur.stage,!!cur.free]),[false,'AI',true]);
    const n=sent.length;
    await page.waitForTimeout(11000);
    assert.equal(sent.length,n);
    assert.deepEqual(errors,[]);
  });
  await page.close();
}

// ---- the OpenCode Desktop build, mounted the way OpenCode mounts a plugin, with stand-ins for OpenCode's modules
{
  const dir=mkdtempSync(join(tmpdir(),'digi-gui-'));
  const shim=`<!DOCTYPE html><html><body><script>
    window.saved={json:""};window.acc={json:""};window.asked=[];
    const mods={"@opencode/plugin/gui":{Plugin:{define:d=>d},Command:"Command",Style:"Style",Store:{global:(s,i)=>i},createKeyed(){}},"solid-js":{onCleanup(){}},"effect":{Schema:{Struct:x=>x,String:"string"}}};
    const require=n=>mods[n], module={exports:{}};
    ${repo('opencode/gui-experimental.cjs').replace(/<\/script>/g,'<\\/script>')}
    window.off=module.exports.default.setup({add(){},t:k=>k,stores:{state:{get value(){return window.saved},set(v){window.saved=v}},account:{get value(){return window.acc},set(v){window.acc=v}}},
      screen:{current:()=>null},sessions:{current:()=>null},
      client:{experimental:{generate:{text:async r=>{window.asked.push(r);return {text:"hello from the model"}}}}}});
  </script></body></html>`;
  const file=join(dir,'gui.html');writeFileSync(file,shim);
  const page=await browser.newPage({viewport:{width:1000,height:800}});
  const net=watch(page), errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto('file://'+file);
  await check('OpenCode Desktop: a free digi hatches in the window',async()=>{
    await page.waitForFunction(()=>window.saved.json&&JSON.parse(window.saved.json).seed!==null);
    assert.ok(await page.evaluate(()=>!!document.getElementById('digi-companion').shadowRoot.getElementById('cv')));
  });
  await check('OpenCode Desktop: its lines are asked for at the AI stage, as a free digi',async()=>{
    // a click talks or casts a move by chance, and does nothing while a line is still on screen: hold the dice
    // still and click every two seconds until it asks
    for(let i=0;i<8&&!(await page.evaluate(()=>window.asked.length));i++){
      await page.evaluate(()=>{const r=Math.random;Math.random=()=>.5;document.getElementById('digi-companion').shadowRoot.getElementById('hit').click();Math.random=r});
      await page.waitForTimeout(2000);
    }
    const asked=await page.evaluate(()=>window.asked.map(a=>a.prompt));
    assert.match(asked[0],/You are a free digi/);assert.match(asked[0],/STAGE: AI\./);
  });
  await check('OpenCode Desktop: nothing left the window, and nothing broke',async()=>{assert.deepEqual(net,[]);assert.deepEqual(errors,[])});
  await page.close();
}
await browser.close();
if(failed){console.log(failed+' failed');process.exit(1)}
console.log('all passed');
