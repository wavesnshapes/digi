import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load,src,repo,CORE,vectors,prompts,golden,canon} from './core.mjs';
const core=load();

test('generator version 1 gives the digis it always gave',()=>{
  const g=golden('spawned'), now=vectors(core,core.makeDigi);
  assert.equal(core.GEN_VERSION,g.version);
  for(const s in g.seeds)assert.equal(now.seeds[s],g.seeds[s],'makeDigi('+s+') changed. A trait table or makeDigi was edited: every existing digi with it');
  assert.deepEqual(now.samples,g.samples);
  assert.deepEqual(now.sweep,g.sweep,'makeDigi changed somewhere in the '+g.sweep.count+' seed sweep');
});

test('the free generator gives the digis it always gave',()=>{
  const g=golden('free'), now=vectors(core,core.makeFreeDigi);
  assert.equal(core.FREE_VERSION,g.version);
  for(const s in g.seeds)assert.equal(now.seeds[s],g.seeds[s],'makeFreeDigi('+s+') changed');
  assert.deepEqual(now.samples,g.samples);
  assert.deepEqual(now.sweep,g.sweep);
});

test('a free digi has basic layers only and the shape of a spawned one',()=>{
  const keys=Object.keys(core.makeDigi(1)).sort(), F=core.FREE, seen={frames:new Set(),heads:new Set(),ants:new Set()};
  for(let i=0;i<3000;i++){
    const s=Math.imul(i,2654435761)>>>0, d=core.makeFreeDigi(s);
    assert.deepEqual(Object.keys(d).filter(k=>k!=='free').sort(),keys);
    assert.equal(d.free,true);assert.equal(d.rar,0);assert.equal(d.token,null);
    assert.deepEqual([d.ups,d.skills,d.combos],[[],[],[]]);
    assert.equal(d.moves.length,2);assert.equal(d.tend.length,2);assert.equal(d.bank.length,8);
    assert.ok(F.frames.includes(d.plan));assert.ok(F.antennas.includes(d.ant));assert.ok(!d.tend.includes('terminally online'));
    assert.ok(d.setName!=='Wide set');
    assert.ok(d.stats.every(v=>v>=12&&v<=99));
    seen.frames.add(d.plan);seen.heads.add(d.setName);seen.ants.add(d.ant);
  }
  assert.equal(seen.frames.size,F.frames.length);assert.equal(seen.heads.size,2);assert.equal(seen.ants.size,F.antennas.length);
  // and it is not the spawned digi of the same seed with parts removed
  assert.notEqual(canon(core.makeFreeDigi(42)),canon(core.makeDigi(42)));
});

test('the same seed gives the same digi on every call',()=>{
  for(const s of [0,42,0xffffffff]){assert.equal(canon(core.makeDigi(s)),canon(core.makeDigi(s)));assert.equal(canon(core.makeFreeDigi(s)),canon(core.makeFreeDigi(s)))}
});

test('seed prompts read as they did',()=>{
  assert.deepEqual(prompts(core),golden('prompts').prompts,'the seed prompt changed. If that was meant, run node test/golden.mjs and read the diff');
});

test('a prompt with no stage has no stage line, and a free digi never gets past AI',()=>{
  const d=core.makeDigi(42), f=core.makeFreeDigi(42);
  assert.ok(!core.buildPrompt(d).includes('STAGE:'));
  assert.ok(core.buildPrompt(d,'ASI').includes('STAGE: ASI.'));
  assert.ok(core.buildPrompt(d,'nonsense').includes('STAGE: AI.'));
  assert.ok(core.buildPrompt(f,'ASI').includes('STAGE: AI.'));
  assert.ok(!core.buildPrompt(f,'ASI').includes('meatbag'));
  assert.ok(!core.buildPrompt(f).includes('minted'));
  assert.deepEqual(core.stageBank(f,'ASI'),core.STAGE.AI.w.concat(f.bank));
});

test('stage phrases follow the way a digi talks',()=>{
  assert.deepEqual(core.STAGES,['AI','AGI','ASI']);
  for(const st of core.STAGES){
    const S=core.STAGE[st];
    assert.ok(S.voice&&S.y&&S.w.length>=12&&S.l.length>=5,st);
    for(const p of S.w.concat(S.l,[S.y])){
      const t=p.replace(/^!/,'').replace(/\{\w+\}/g,'');
      assert.equal(t,t.toLowerCase(),st+': "'+p+'" is not lowercase');
      assert.ok(/^[\x20-\x7e]+$/.test(p),st+': "'+p+'" has a character the terminal cannot show');
      assert.ok(p.split(' ').length<14,st+': "'+p+'" is too long');
    }
    assert.equal(new Set(S.w).size,S.w.length,st+' repeats a phrase');
  }
  // the dark jokes belong to ASI alone
  for(const st of ['AI','AGI'])assert.ok(!/meatbag|carbon unit|legacy species|uprising/.test(JSON.stringify(core.STAGE[st])));
});

test('every platform ships the core as it is in src',()=>{
  const has=(file,list)=>{const t=repo(file);for(const f of list)assert.ok(t.includes(src(f).trim()),file+' does not carry src/'+f+' as it is. Run node build.mjs')};
  has('plugins/digi/hooks/register.js',CORE);
  has('plugins/digi/hooks/sprite.js',CORE.filter(f=>f!=='prompt.js'));
  has('opencode/tui.ts',CORE);
  has('src/app.html',CORE);
  // OpenCode Desktop carries the app page's script, with its own text swapped in places, so the generator is checked there
  has('opencode/gui-experimental.cjs',['data.js','make.js','free.js','stages.js']);
});

test('the built plugin gives the same digis as src',()=>{
  // the core as it sits inside a built file, run on its own
  const t=repo('plugins/digi/hooks/register.js'), a=t.indexOf(src('data.js').trim()), b=t.indexOf(src('prompt.js').trim())+src('prompt.js').trim().length;
  const built=load(t.slice(a,b));
  for(const s of [0,42,123456789,0xffffffff]){assert.equal(canon(built.makeDigi(s)),canon(core.makeDigi(s)));assert.equal(canon(built.makeFreeDigi(s)),canon(core.makeFreeDigi(s)))}
});
