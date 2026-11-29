// The account layer, run against the real digi.directory service code. This is the loop the release plan asks for:
// pair, see the digi, grow it with lowered thresholds, lose it after a transfer, and still see the last digi offline.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {core,install,world,wallet} from './account-rig.mjs';

const lower=(t,agi=1000,asi=5000,cap=100000)=>t.call('POST','/admin/growth-settings',{bearer:'admin-secret',body:{agi_threshold:agi,asi_threshold:asi,daily_cap:cap,note:'test'}});
const bodies=i=>i.sent.map(s=>s.body?JSON.parse(s.body):null);

test('with nobody signed in the account layer sends nothing, whatever is called',async()=>{
  const {t}=await world(), i=install(t);
  await i.acct.init();
  assert.equal(i.acct.signedIn(),false);assert.equal(i.acct.owned(),null);
  assert.equal(i.acct.count(5000),false);
  for(let n=0;n<50;n++){t.tick(120);assert.equal(await i.acct.beat(),'free')}
  assert.equal(await i.acct.sync(),'signed_out');
  await i.acct.flush();await i.acct.signOut();
  assert.equal(i.acct.choose('1'),false);
  assert.deepEqual(i.sent,[]);
});

test('pairing: a code to show, then the owner approves on digi.directory and the digi arrives',async()=>{
  const {t,w,approve}=await world(), i=install(t,'claude-code');
  t.node.spawn(12,w.address,3735928559);
  await i.acct.init();
  const p=await i.acct.pairStart();
  assert.equal(p.ok,true);assert.match(p.user_code,/^[A-Z]{4}-[A-Z]{4}$/);assert.equal(p.uri,'https://digi.directory/account/#pair');
  assert.equal(i.acct.view().pairing.user_code,p.user_code);
  assert.equal(await i.acct.beat(),'pairing');            // too soon to ask
  t.tick(6);assert.equal(await i.acct.beat(),'pending');
  await approve(p.user_code);
  t.tick(6);assert.equal(await i.acct.beat(),'approved');
  assert.equal(i.acct.signedIn(),true);
  const o=i.acct.owned();
  assert.deepEqual([o.token_id,o.seed,o.stage],['12',3735928559,'AI']);
  // what it draws is the spawned digi of that seed, with its token id
  const d=core.digiFrom(0,o);
  assert.equal(d.free,undefined);assert.equal(d.token,'12');assert.deepEqual(d.G,core.makeDigi(3735928559).G);
  // the secret half of the pairing was never saved, and the pass is
  assert.ok(!i.box.text.includes('dgd_'));assert.ok(i.box.text.includes('dga_'));
});

test('everything it ever sends: digi.directory platform routes, and only the pairing name, codes, token id and counts',async()=>{
  const {t,w,pair}=await world(), i=install(t,'opencode-desktop');
  t.node.spawn(7,w.address,42);
  await i.acct.init();await pair(i);
  i.acct.count(4200);t.tick(61);await i.acct.beat();
  t.tick(3600);await i.acct.sync();                         // forces a renewal
  await i.acct.signOut();
  assert.ok(i.sent.length>=6);
  const allowed={'pair/start':['platform','install_name'],'pair/poll':['device_code'],'digis':null,'activity':['report_id','token_id','tokens'],'pass/refresh':['refresh_token'],'pass/revoke':null};
  for(const s of i.sent){
    assert.ok(s.url.startsWith('https://digi.directory/api/v1/platform/'),s.url);
    const route=s.url.slice('https://digi.directory/api/v1/platform/'.length);
    assert.ok(route in allowed,route);
    if(allowed[route]===null)assert.equal(s.body,undefined);
    else assert.deepEqual(Object.keys(JSON.parse(s.body)).sort(),allowed[route].slice().sort());
    assert.deepEqual(Object.keys(s.headers).filter(h=>h!=='content-type'&&h!=='authorization'),[]);
  }
  assert.deepEqual(bodies(i)[0],{platform:'opencode-desktop',install_name:'OpenCode Desktop'});
});

test('growth: counted tokens are reported about once a minute and the stage comes from the server',async()=>{
  const {t,w,pair}=await world(), i=install(t);
  t.node.spawn(12,w.address,99);await lower(t);
  await i.acct.init();await pair(i);
  assert.equal(i.acct.owned().stage,'AI');
  const before=i.sent.length;
  assert.equal(i.acct.count(600),true);i.acct.count(500);
  t.tick(61);await i.acct.beat();
  const rep=i.sent.slice(before).filter(s=>s.url.endsWith('/activity'));
  assert.equal(rep.length,1);assert.equal(JSON.parse(rep[0].body).tokens,1100);
  assert.equal(i.acct.owned().stage,'AGI');assert.equal(i.acct.owned().total,1100);
  assert.equal(i.acct.takeNote(),'grew:AGI');
  assert.equal(i.acct.pending(),0);
  i.acct.count(4000);t.tick(61);await i.acct.beat();
  assert.equal(i.acct.owned().stage,'ASI');
  // nothing to report, nothing sent
  const n=i.sent.length;t.tick(61);await i.acct.beat();assert.equal(i.sent.length,n);
});

test('a report that could not be delivered goes out again with the same id and is counted once',async()=>{
  const {t,w,pair}=await world(), i=install(t);
  t.node.spawn(12,w.address,99);await lower(t);
  await i.acct.init();await pair(i);
  i.acct.count(700);i.state.down=true;
  t.tick(61);await i.acct.beat();
  assert.equal(i.acct.view().offline,true);assert.equal(i.acct.pending(),700);
  i.acct.count(50);                                          // counted while offline: waits for its own report
  i.state.down=false;
  t.tick(61);await i.acct.beat();t.tick(61);await i.acct.beat();
  const reps=bodies(i).filter(b=>b&&b.report_id);
  assert.equal(reps[0].report_id,reps[1].report_id);assert.equal(reps[0].tokens,700);
  assert.equal(i.acct.owned().total,750);
});

test('offline: the last synced digi stays, and it syncs again when digi.directory is back',async()=>{
  const {t,w,pair}=await world(), box={text:''}, i=install(t,'opencode-terminal',box);
  t.node.spawn(12,w.address,31337);
  await i.acct.init();await pair(i);
  // a new start of the platform with digi.directory unreachable
  const j=install(t,'opencode-terminal',box);j.state.down=true;
  await j.acct.init();
  assert.equal(j.acct.owned().seed,31337);
  assert.equal(await j.acct.sync(),'offline');
  assert.equal(j.acct.owned().seed,31337);assert.equal(j.acct.view().offline,true);assert.equal(j.acct.signedIn(),true);
  j.state.down=false;t.tick(700);await j.acct.beat();
  assert.equal(j.acct.view().offline,false);
});

test('a digi that was transferred away is dropped on the next sync, and what was counted for it is dropped too',async()=>{
  const {t,w,pair}=await world(), i=install(t);
  t.node.spawn(12,w.address,1);t.node.spawn(13,w.address,2);
  await i.acct.init();await pair(i);
  assert.equal(i.acct.view().digis.length,2);
  assert.equal(i.acct.choose('13'),true);assert.equal(i.acct.owned().token_id,'13');
  assert.equal(i.acct.choose('99'),false);
  i.acct.count(900);
  t.node.move(13,wallet(2).address);
  t.tick(700);await i.acct.beat();
  assert.deepEqual(i.acct.view().digis.map(d=>d.token_id),['12']);
  assert.equal(i.acct.owned().token_id,'12');
  // with every digi gone it is the free digi again, still signed in
  t.node.move(12,wallet(2).address);t.tick(700);await i.acct.beat();
  assert.equal(i.acct.owned(),null);assert.equal(i.acct.signedIn(),true);
  assert.equal(i.acct.count(100),false);
});

test('the pass is renewed before it runs out, both codes change, and the new pair is saved first',async()=>{
  const {t,w,pair}=await world(), i=install(t);
  t.node.spawn(12,w.address,1);
  await i.acct.init();await pair(i);
  const first=JSON.parse(i.box.text).pass;
  t.tick(3590);assert.equal(await i.acct.sync(),'ok');
  const second=JSON.parse(i.box.text).pass;
  assert.notEqual(first.a,second.a);assert.notEqual(first.r,second.r);
  // days later, long past the access code's hour
  t.tick(86400*3);assert.equal(await i.acct.sync(),'ok');
  assert.equal(i.acct.signedIn(),true);
});

test('two windows of one platform share the saved pass and do not cut each other off',async()=>{
  const {t,w,pair}=await world(), box={text:''}, a=install(t,'claude-code',box), b=install(t,'claude-code',box);
  t.node.spawn(12,w.address,1);
  await a.acct.init();await pair(a);await b.acct.init();
  assert.equal(b.acct.signedIn(),true);
  for(let n=0;n<6;n++){t.tick(3590);assert.equal(await a.acct.sync(),'ok');assert.equal(await b.acct.sync(),'ok')}
  assert.equal(a.acct.signedIn()&&b.acct.signedIn(),true);
});

test('revoked from the approved platforms page: it forgets the pass and falls back to the free digi',async()=>{
  const {t,w,s,pair}=await world(), i=install(t);
  t.node.spawn(12,w.address,1);
  await i.acct.init();await pair(i);
  const passes=(await t.call('GET','/passes',{cookie:s.cookie})).json;
  const id=(passes.passes||passes)[0].pass_id||(passes.passes||passes)[0].id;
  assert.equal((await t.call('POST','/passes/revoke',{cookie:s.cookie,body:{pass_id:id}})).status,200);
  assert.equal(await i.acct.sync(),'signed_out');
  assert.equal(i.acct.signedIn(),false);assert.equal(i.acct.owned(),null);
  assert.match(i.acct.takeNote(),/Pair again/);
  assert.ok(!i.box.text.includes('dga_'));
  const n=i.sent.length;t.tick(700);await i.acct.beat();assert.equal(i.sent.length,n);
});

test('a refused or expired pairing leaves it free and silent',async()=>{
  const {t,s}=await world(), i=install(t);
  await i.acct.init();
  const p=await i.acct.pairStart();
  await t.call('POST','/pair/deny',{cookie:s.cookie,body:{user_code:p.user_code}});
  t.tick(6);assert.equal(await i.acct.beat(),'denied');
  const q=await i.acct.pairStart();assert.equal(q.ok,true);
  t.tick(601);assert.equal(await i.acct.beat(),'expired');
  const r=await i.acct.pairStart();i.acct.pairCancel();
  assert.equal(r.ok,true);
  const n=i.sent.length;for(let k=0;k<5;k++){t.tick(60);assert.equal(await i.acct.beat(),'free')}
  assert.equal(i.sent.length,n);
});

test('signing out tells digi.directory and forgets everything',async()=>{
  const {t,w,s,pair}=await world(), i=install(t);
  t.node.spawn(12,w.address,1);
  await i.acct.init();await pair(i);
  await i.acct.signOut();
  assert.equal(i.acct.signedIn(),false);assert.deepEqual(JSON.parse(i.box.text).digis,[]);
  const passes=(await t.call('GET','/passes',{cookie:s.cookie})).json;
  assert.equal((passes.passes||passes).length,0);
});

test('what the service says about a digi is checked before it is used',()=>{
  assert.equal(core.cleanOwned({token_id:'1',seed:'4294967296',generator_version:1,stage:'AI',total:0}),null);
  assert.equal(core.cleanOwned({token_id:'1; rm',seed:'5',generator_version:1}),null);
  assert.equal(core.cleanOwned({token_id:'1',seed:'5e3',generator_version:1}),null);
  assert.deepEqual(core.cleanOwned({token_id:'12',seed:'3735928559',generator_version:1,stage:'GOD',total:-4}),{token_id:'12',seed:3735928559,generator_version:1,stage:'AI',total:0});
  for(const u of ['http://evil.example','https://evil.example/path','javascript:alert(1)','https://a b','ftp://x'])assert.equal(core.directoryBase(u),'https://digi.directory');
  assert.equal(core.directoryBase('https://staging.digi.directory/'),'https://staging.digi.directory');
  assert.equal(core.directoryBase('http://localhost:8787'),'http://localhost:8787');
});

test('a digi from a generator version this build does not have is listed but never drawn',async()=>{
  const {t,w,pair}=await world(), i=install(t);
  t.node.genVersion=2;t.node.spawn(12,w.address,1);
  await i.acct.init();await pair(i);
  assert.equal(i.acct.view().digis.length,1);assert.equal(i.acct.owned(),null);
});

test('stages change the voice and the look only, and never the digi',()=>{
  const rec=st=>({token_id:'5',seed:42,generator_version:1,stage:st,total:0});
  const ai=core.digiFrom(0,rec('AI')), asi=core.digiFrom(0,rec('ASI'));
  assert.deepEqual(ai.G,asi.G);assert.deepEqual(ai.stats,asi.stats);assert.deepEqual(ai.moves,asi.moves);
  assert.ok(core.bankOf(asi).includes('hello meatbag'));assert.ok(!core.bankOf(ai).includes('hello meatbag'));
  assert.ok(core.buildPrompt(asi,asi.stage).includes('STAGE: ASI.'));
  assert.ok(core.castChance(asi)>core.castChance(ai));
  // the ASI line only ever lights a row of the screen
  for(let t=0;t<14;t+=.05){const r=core.litRow(asi,t,null);assert.ok(r===-1||(r>=asi.scr.y0&&r<=asi.scr.y1));assert.equal(core.litRow(ai,t,null),-1)}
  // a free digi cannot be talked up a stage
  const f=core.digiFrom(42);assert.equal(f.stage,'AI');
});
