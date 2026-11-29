// The digi.directory page is built from src/. These checks hold it to that: the same digi as every companion for the
// same seed, nothing loaded from anywhere else, and nothing inline that the page policy would refuse.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {load,src,repo,CORE,vectors,golden} from './core.mjs';
const web=n=>repo('directory/web/'+n);
const EXPORT='\nreturn {GEN_VERSION,FREE_VERSION,FREE,FRAMES,TEND,STAGES,STAGE,makeDigi,makeFreeDigi,buildPrompt,stageBank,stageOf,phrase,mulberry32,lookOdds,paint}';

test('the page carries the core files as they are',()=>{
  const js=web('digi.js');
  // account.js is the companions' way to digi.directory. The site itself has no use for it
  for(const f of CORE.filter(f=>f!=='account.js').concat(['odds.js','paint.js']))assert.ok(js.includes(src(f)),'directory/web/digi.js does not hold src/'+f+'. Run node build.mjs');
  for(const f of ['fx.js','att.js'])assert.ok(web('demo.js').includes(src(f)),'directory/web/demo.js does not hold src/'+f);
});

test('the page gives the same digi as the golden vectors for the same seed',()=>{
  const core=new Function(web('digi.js')+EXPORT)();
  for(const [name,make] of [['spawned',core.makeDigi],['free',core.makeFreeDigi]]){
    const g=golden(name), now=vectors(core,make);
    assert.deepEqual(now.seeds,g.seeds,name);assert.deepEqual(now.sweep,g.sweep,name);
  }
  assert.equal(core.buildPrompt(core.makeDigi(42)),load().buildPrompt(load().makeDigi(42)));
});

test('look odds add up for every spawned digi',()=>{
  const core=new Function(web('digi.js')+EXPORT)();
  for(let i=0;i<3000;i++){const d=core.makeDigi(Math.imul(i,2654435761)>>>0), lo=core.lookOdds(d);
    assert.ok(lo.combo>0&&lo.combo<1&&Number.isFinite(lo.combo),'odds for seed '+d.seed);
    for(const r of lo.rows)assert.ok(r[1]>0&&r[1]<=1,r[0]+' for seed '+d.seed)}
});

test('nothing is loaded from another site and nothing is inline',()=>{
  const html=web('index.html'), css=web('demo.css'), js=web('demo.js')+web('digi.js');
  assert.ok(!/<style|<script(?![^>]*\ssrc=)[^>]*>|\son[a-z]+\s*=|\sstyle\s*=/i.test(html),'inline script, style or handler in index.html');
  for(const m of html.matchAll(/<(?:script|link|img|iframe|source)\b[^>]*?\s(?:src|href)="([^"]+)"/gi))
    assert.ok(/^(data:|[a-z0-9_.\/-]+$)/i.test(m[1])&&!m[1].startsWith('//'),'index.html loads '+m[1]);
  assert.ok(!/url\(\s*["']?(https?:)?\/\//i.test(css)&&!/@import/i.test(css),'demo.css loads from another site');
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|\bimport\s*\(/.test(js),'the page script makes a request');
  assert.ok(!/fonts\.(googleapis|gstatic)/.test(html+css+js));
  // the only links out are ones a person has to click
  for(const m of html.matchAll(/<a\b[^>]*\shref="(https?:[^"]+)"/g))assert.match(m[1],/^https:\/\/(x\.com\/wavesnshapes|github\.com\/wavesnshapes\/digi|claude\.ai\/artifact\/)/);
});

test('the font is bundled, with its licence beside it',()=>{
  const dir=readdirSync(new URL('../directory/web/fonts/',import.meta.url));
  assert.deepEqual(dir.sort(),['DotGothic16-digi.woff2','OFL.txt']);
  const f=readFileSync(new URL('../directory/web/fonts/DotGothic16-digi.woff2',import.meta.url));
  assert.equal(f.subarray(0,4).toString('latin1'),'wOF2');
  assert.ok(web('demo.css').includes('url(fonts/DotGothic16-digi.woff2)'));
  assert.match(web('_headers'),/font-src 'self'/);
});

test('the page keeps its promises in words',()=>{
  const html=web('index.html');
  assert.ok(!/—/.test(html),'no em dashes in copy');
  assert.ok(!/TV set|robot/i.test(html));
  assert.match(html,/screen-headed entit/);
  assert.match(html,/<a class="btn mint" id="mint" href="spawn\/">/);   // Spawn goes to the spawn page
});
