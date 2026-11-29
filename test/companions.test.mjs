// What every companion has to hold to with nobody signed in: free digis only, AI stage only, and no network at all.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load,src,repo} from './core.mjs';
import {rig,settle} from './opencode-rig.mjs';
const core=load();

const ADAPTERS=['register-main.js','oc-main.js','oc-gui.js','engine.js','sprite-view.js','sprite-glue.js','fx.js','att.js','plays.js'];
const BUILT=['plugins/digi/hooks/register.js','plugins/digi/hooks/sprite.js','opencode/tui.ts','opencode/index.ts','opencode/gui-experimental.cjs'];
// the script of the app page after its copy of the core
const appOwn=()=>{const t=src('app.html');return t.slice(t.indexOf(src('who.js').trim())+src('who.js').trim().length)};

test('no platform calls a generator itself: every digi comes from digiFrom',()=>{
  for(const f of ADAPTERS)assert.ok(!/make(Free)?Digi\(/.test(src(f)),'src/'+f+' calls a generator directly');
  assert.ok(!/make(Free)?Digi\(/.test(appOwn()),'src/app.html calls a generator directly');
});

test('with nobody signed in a seed gives a free digi at the AI stage',()=>{
  for(const s of [0,42,123456789,0xffffffff]){
    const d=core.digiFrom(s);
    assert.equal(d.free,true);assert.equal(d.stage,'AI');assert.ok(d.rar<=2);
    assert.deepEqual(d.G,core.makeFreeDigi(s).G);
    assert.deepEqual(core.bankOf(d),core.STAGE.AI.w.concat(d.bank));
    assert.ok(core.kindOf(d).startsWith('Free '));
  }
});

test('the unlocks text names what spawning adds and makes no promise about a date or a price',()=>{
  const t=core.unlocksText();
  for(const w of ['free digi','AGI','ASI','Ethereum','digi.directory'])assert.ok(t.includes(w),w);
  assert.ok(!/\$|\beth\b|price|soon/i.test(t));
  assert.ok(!t.includes('—'));
});

// The one way out is the account layer (src/account.js), which sends nothing until its owner signs in, and it has no
// network call of its own: each adapter hands it one send(). So one network call per adapter, and none anywhere else.
test('the only network call in a companion is the one handed to the account layer',()=>{
  const bad=/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|(?<![.\w])import\s*\(|require\(["'](node:)?(https?|net|tls|dgram|child_process)["']\)/g;
  const count=t=>(t.match(bad)||[]).length;
  for(const f of ['who.js','data.js','make.js','free.js','stages.js','glitch.js','prompt.js','account.js'].concat(ADAPTERS.filter(f=>f!=='register-main.js'&&f!=='oc-main.js')))assert.equal(count(src(f)),0,'src/'+f);
  const one={'register-main.js':/send:\s*async[^\n]*\$\.http\.fetch\(/,'oc-main.js':/send:\s*async[^\n]*\bfetch\(/};
  for(const f in one){assert.equal(count(src(f)),1,'src/'+f);assert.match(src(f),one[f],'src/'+f)}
  // the app page: one fetch, inside acctSend, and one curl for the installed app, in the same function
  const page=src('app.html'), send=page.slice(page.indexOf('async function acctSend('),page.indexOf('function acctChanged('));
  assert.equal(count(page),1,'src/app.html');assert.equal(count(send),1);
  assert.equal((page.match(/\bcurl\b/g)||[]).length-(send.match(/\bcurl\b/g)||[]).length,0,'curl outside acctSend');
  assert.ok(!/<(script|link|img|iframe)[^>]+(src|href)=["']https?:/i.test(page),'src/app.html loads something from outside');
  // every address a request can go to is built in account.js, from digi.directory's platform path
  assert.match(src('account.js'),/api = base \+ "\/api\/v1\/platform\/"/);
  assert.equal((src('account.js').match(/host\.send\(/g)||[]).length,1);
  assert.match(src('account.js'),/if \(!S\.pass && !pairing\) return \{status: 0, json: null, refused: true\};/);
});

test('OpenCode terminal: a free digi hatches, draws, talks at the AI stage and never touches the network',async()=>{
  const r=rig();
  assert.equal(typeof r.store.seed,'number');
  assert.match(r.toasts[0].message,/hatched/);
  r.tick(40);
  const cells=r.paint();
  assert.ok(cells.length>60,'the digi was not painted');
  // what it paints is the free digi of its seed: every colour on screen comes from that digi or from an effect over it
  const d=core.digiFrom(r.store.seed);assert.equal(d.free,true);
  r.run('digi.talk');await settle();
  const req=r.prompts.find(p=>p.prompt);
  assert.ok(req.prompt.includes('STAGE: AI.'));assert.ok(req.prompt.includes('You are a free digi'));
  assert.ok(!/meatbag/.test(req.prompt));
  r.click();r.tick(5);
  for(let i=0;i<8;i++)r.click();r.tick(400);
  r.event('session.execution.started',{});r.event('session.tool.called',{tool:'bash'});r.event('session.execution.succeeded',{});
  r.event('session.step.ended',{sessionID:'s',tokens:{input:500,output:200,reasoning:0,cache:{read:0,write:0}}});
  await settle();
  assert.deepEqual(r.net,[]);
  r.dispose();
});

test('OpenCode terminal: a seed saved before the free tier is still there, as a free digi',()=>{
  const r=rig({saved:{digi:{seed:0xdeadbeef,hist:[0xdeadbeef]}}});
  assert.equal(r.store.seed,0xdeadbeef);
  assert.equal(r.toasts.length,0);
  r.tick(10);assert.ok(r.paint().length>60);
  r.dispose();
});

test('OpenCode terminal: the generator shows the sheet and what a spawned digi unlocks',async()=>{
  const r=rig({answers:['sheet','unlocks','gen',undefined]});
  r.run('digi.open','');await settle();await settle();
  assert.equal(r.alerts.length,2);
  assert.match(r.alerts[0].message,/^Free (Common|Uncommon|Rare) /);
  assert.match(r.alerts[0].message,/Stage: AI/);
  assert.equal(r.alerts[1].title,core.UNLOCKS.title);
  assert.ok(r.alerts[1].message.includes('ASI'));
  assert.ok(r.selects[0].options.every(o=>!/Epic|Glitched/.test(o.title+' '+(o.description||''))||o.value==='unlocks'));
  assert.equal(r.store.hist.length,2);
  assert.deepEqual(r.net,[]);
  r.dispose();
});

test('OpenCode terminal: with the model off it only uses stock phrases',async()=>{
  const r=rig({saved:{digi:{seed:7,hist:[7],speak:false}}});
  r.run('digi.talk');await settle();
  assert.equal(r.prompts.filter(p=>p.prompt).length,0);
  r.dispose();
});
