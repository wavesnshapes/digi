// Owned digis inside a companion, end to end: the OpenCode terminal plugin in its test rig, talking to the real
// digi.directory service code. The Claude Code plugin has the same loop in plugins/digi/tests.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rig,settle} from './opencode-rig.mjs';
import {core,world,wallet} from './account-rig.mjs';

// the plugin's fetch, pointed at the service in this process. Every request it makes is kept
function wire(t){
  const sent=[], state={down:false,busy:0};
  const fetchFn=async(url,init={})=>{
    sent.push({url,method:init.method,headers:init.headers||{},body:init.body});
    if(state.down)throw new Error('unreachable');
    state.busy++;
    try{return await t.app.handle(new Request(url,{method:init.method,headers:Object.assign({'cf-connecting-ip':'10.8.'+(sent.length>>8)+'.'+(sent.length&255)},init.headers),body:init.body}))}
    finally{state.busy--}
  };
  cur=state;
  return {sent,state,fetchFn};
}
// waits until the service has answered everything asked of it, however long this machine takes over it
let cur={busy:0};
const quiet=async()=>{for(let calm=0,i=0;calm<3&&i<2000;i++){await settle();calm=cur.busy?0:calm+1}};
const beat=async(r,t,secs=6)=>{t.tick(secs);r.tick(76);await quiet()};
// Date.now is the plugin's clock: tie it to the service's for the length of a test
const withClock=async(t,fn)=>{const real=Date.now;Date.now=()=>t.clock.ms;try{await fn()}finally{Date.now=real}};
const pick=(r,value)=>{r.queue.push(value)};
// makes it say a line in its own words and gives back what was asked of the model. It never talks over itself, so
// this waits for whatever it is saying or casting to end
async function talk(r){
  const n=r.prompts.filter(p=>p.prompt).length;
  for(let i=0;i<60;i++){r.run('digi.talk');await settle();const all=r.prompts.filter(p=>p.prompt);if(all.length>n)return all.pop().prompt;r.tick(30)}
  throw new Error('it never asked the model for a line');
}
const tokens=n=>({sessionID:'s',tokens:{input:n,output:0,reasoning:0,cache:{read:0,write:0}}});

test('OpenCode terminal: sign in with a code, the spawned digi floats, it grows to AGI and talks like it',async()=>{
  const {t,w,approve}=await world();const net=wire(t);
  t.node.spawn(12,w.address,3735928559);
  await t.call('POST','/admin/growth-settings',{bearer:'admin-secret',body:{agi_threshold:1000,asi_threshold:900000,daily_cap:100000,note:'test'}});
  await withClock(t,async()=>{
    const r=rig({fetchFn:net.fetchFn,saved:{digi:{seed:7,hist:[7]}}});
    r.tick(80);await settle();
    assert.deepEqual(net.sent,[],'it asked the network for something before anyone signed in');
    // /digi, then "Sign in to digi.directory"
    pick(r,'acct:in');r.run('digi.open','');await quiet();
    const shown=r.alerts.find(a=>a.title==='Sign in to digi.directory');
    const code=/([A-Z]{4}-[A-Z]{4})/.exec(shown.message)[1];
    assert.ok(shown.message.includes('https://digi.directory/account/#pair'));
    assert.ok(/never asks for your wallet/.test(shown.message));
    await approve(code);
    await beat(r,t);
    assert.ok(r.toasts.some(x=>/is here\. Token #12, AI stage/.test(x.message)),JSON.stringify(r.toasts.map(x=>x.message)));
    // the free seed is untouched, and what floats is the spawned digi
    assert.equal(r.store.seed,7);
    let req=await talk(r);
    assert.ok(req.includes('minted as token #12'));assert.ok(req.includes('STAGE: AI.'));
    // tokens used in the session are counted and reported, and the server moves it to AGI
    r.event('session.step.ended',tokens(1500));
    await beat(r,t,61);
    assert.ok(r.toasts.some(x=>/reached the AGI stage/.test(x.message)));
    req=await talk(r);
    assert.ok(req.includes('STAGE: AGI.'));
    // the generator lists it with its stage
    pick(r,undefined);r.run('digi.open','');await settle();
    const mine=r.selects.pop().options.find(o=>String(o.value)==='own:12');
    assert.match(mine.title,/#12  \(floating\)/);assert.match(mine.description,/AGI stage, 1,500 tokens here/);
    // only digi.directory, only the pass, a token id and a count
    for(const s of net.sent){
      assert.ok(s.url.startsWith('https://digi.directory/api/v1/platform/'),s.url);
      if(s.body)for(const k of Object.keys(JSON.parse(s.body)))assert.ok(['platform','install_name','device_code','report_id','token_id','tokens','refresh_token'].includes(k),k);
    }
    assert.ok(!JSON.stringify(net.sent).includes('WORLD CONTEXT'));
    r.dispose();
  });
});

test('OpenCode terminal: a free digi is never reported, signed in or not',async()=>{
  const {t,approve}=await world();const net=wire(t);
  await withClock(t,async()=>{
    const r=rig({fetchFn:net.fetchFn});
    r.event('session.step.ended',tokens(90000));
    await beat(r,t,61);
    assert.deepEqual(net.sent,[]);
    // signed in to an account that holds no digi: still the free digi, still nothing reported
    pick(r,'acct:in');r.run('digi.open','');await quiet();
    const code=/([A-Z]{4}-[A-Z]{4})/.exec(r.alerts.pop().message)[1];
    await approve(code);await beat(r,t);
    assert.ok(r.toasts.some(x=>/No spawned digi in this account yet/.test(x.message)));
    r.event('session.step.ended',tokens(90000));
    await beat(r,t,61);await beat(r,t,61);
    assert.equal(net.sent.filter(s=>s.url.endsWith('/activity')).length,0);
    r.dispose();
  });
});

test('OpenCode terminal: offline it keeps the last digi, and after a transfer the free digi comes back',async()=>{
  const {t,w,approve}=await world();const net=wire(t);
  t.node.spawn(12,w.address,31337);
  await withClock(t,async()=>{
    const r=rig({fetchFn:net.fetchFn,saved:{digi:{seed:7,hist:[7]}}});
    pick(r,'acct:in');r.run('digi.open','');await quiet();
    await approve(/([A-Z]{4}-[A-Z]{4})/.exec(r.alerts.pop().message)[1]);await beat(r,t);
    const saved={digi:{...r.store},'digi-account':{...r.stores['digi-account']}};
    r.dispose();
    // the terminal starts again with digi.directory unreachable
    net.state.down=true;
    const r2=rig({fetchFn:net.fetchFn,saved});
    r2.tick(80);await settle();
    assert.ok((await talk(r2)).includes('minted as token #12'));
    await beat(r2,t,700);
    assert.ok((await talk(r2)).includes('minted as token #12'),'it lost its digi while offline');
    // back online, and the digi has been sold
    net.state.down=false;t.node.move(12,wallet(2).address);
    await beat(r2,t,700);await beat(r2,t,700);
    assert.ok((await talk(r2)).includes('You are a free digi from seed 00000007'));
    r2.dispose();
  });
});

test('OpenCode terminal: signing out goes back to the free digi and to silence',async()=>{
  const {t,w,approve}=await world();const net=wire(t);
  t.node.spawn(12,w.address,31337);
  await withClock(t,async()=>{
    const r=rig({fetchFn:net.fetchFn,saved:{digi:{seed:7,hist:[7]}}});
    pick(r,'acct:in');r.run('digi.open','');await quiet();
    await approve(/([A-Z]{4}-[A-Z]{4})/.exec(r.alerts.pop().message)[1]);await beat(r,t);
    r.run('digi.open','signout');await quiet();
    const n=net.sent.length;
    assert.ok(net.sent[n-1].url.endsWith('/pass/revoke'));
    r.event('session.step.ended',tokens(5000));
    await beat(r,t,700);await beat(r,t,700);
    assert.equal(net.sent.length,n);
    assert.ok(!r.stores['digi-account'].json.includes('dga_'));
    r.dispose();
  });
});
