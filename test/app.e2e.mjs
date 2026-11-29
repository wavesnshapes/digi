// The app page in a real browser (Chromium through Playwright): on its own, as the Claude desktop companion is before
// Claude hands it anything, and inside a stand-in for OpenCode Desktop. Run: NODE_PATH=$(npm root -g) node test/app.e2e.mjs
// It checks the free tier and that nothing leaves the page. It does not check the real Claude or OpenCode apps.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {writeFileSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {load,repo} from './core.mjs';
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

// ---- the OpenCode Desktop build, mounted the way OpenCode mounts a plugin, with stand-ins for OpenCode's modules
{
  const dir=mkdtempSync(join(tmpdir(),'digi-gui-'));
  const shim=`<!DOCTYPE html><html><body><script>
    window.saved={json:""};window.asked=[];
    const mods={"@opencode/plugin/gui":{Plugin:{define:d=>d},Command:"Command",Style:"Style",Store:{global:(s,i)=>i},createKeyed(){}},"solid-js":{onCleanup(){}},"effect":{Schema:{Struct:x=>x,String:"string"}}};
    const require=n=>mods[n], module={exports:{}};
    ${repo('opencode/gui-experimental.cjs').replace(/<\/script>/g,'<\\/script>')}
    window.off=module.exports.default.setup({add(){},t:k=>k,stores:{state:{get value(){return window.saved},set(v){window.saved=v}}},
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
