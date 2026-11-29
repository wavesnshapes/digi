// Loads the core the way every platform gets it: the source files joined as plain script text.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
export const CORE=['data.js','make.js','free.js','stages.js','who.js','account.js','glitch.js','prompt.js'];
export const src=n=>readFileSync(new URL('../src/'+n,import.meta.url),'utf8');
export const repo=n=>readFileSync(new URL('../'+n,import.meta.url),'utf8');
export function load(text=CORE.map(src).join('\n')){
  return new Function(text+'\nreturn {GEN_VERSION,FREE_VERSION,FREE,FRAMES,TEND,STAGES,STAGE,makeDigi,makeFreeDigi,buildPrompt,stageBank,stageOf,phrase,mulberry32,smallGlitch,glitchFace,glitchRow,ATT,digiFrom,bankOf,kindOf,UNLOCKS,unlocksText,makeAccount,cleanOwned,directoryBase,DIRECTORY,PLATFORM_NAMES,castChance,litRow}')();
}
// everything a digi is, in one fixed text form: the grid as rows of cell ids, then every other field as it comes
export const canon=d=>JSON.stringify(Object.assign({},d,{G:d.G.map(r=>Array.from(r).join(','))}));
export const sha=s=>createHash('sha256').update(s).digest('hex');

// the seeds every golden file covers: the edges, a few everyday ones, then 256 spread over the whole range
export function seeds(core){
  const out=[0,1,2,7,42,255,65535,123456789,0x7fffffff,0x80000000,0xdeadbeef,0xffffffff];
  const r=core.mulberry32(20261129);
  while(out.length<268){const s=Math.floor(r()*4294967296)>>>0;if(!out.includes(s))out.push(s)}
  return out;
}
const brief=d=>({name:d.name,rarity:d.rar,type:d.type,frame:d.plan,head:d.setName,antenna:d.ant,upgrades:d.ups,face:d.faceText,stats:d.stats,moves:d.moves,skills:d.skills.map(k=>k.n),combos:d.combos.map(c=>c.n),tendencies:d.tend,phrases:d.bank.length,tile:d.tile});
export const SWEEP=20000;
// what the golden file for one generator holds
export function vectors(core,make){
  const list=seeds(core), hashes={}, samples={};
  for(const s of list)hashes[s]=sha(canon(make(s)));
  for(const s of list.slice(0,16))samples[s]=brief(make(s));
  const h=createHash('sha256');
  for(let s=0;s<SWEEP;s++)h.update(canon(make(Math.imul(s,2654435761)>>>0)));
  return {seeds:hashes,sweep:{count:SWEEP,sha256:h.digest('hex')},samples};
}
export function prompts(core){
  const out={};
  for(const s of [0,42,123456789,0xdeadbeef,0xffffffff])out['spawned '+s]=core.buildPrompt(core.makeDigi(s));
  for(const st of core.STAGES)out['spawned 42 at '+st]=core.buildPrompt(core.makeDigi(42),st);
  for(const s of [0,42])out['free '+s]=core.buildPrompt(core.makeFreeDigi(s));
  out['free 42 at AI']=core.buildPrompt(core.makeFreeDigi(42),'AI');
  return out;
}
export const FILES={spawned:'golden/v1.json',free:'golden/free-v1.json',prompts:'golden/prompts-v1.json'};
export const golden=n=>JSON.parse(readFileSync(new URL(FILES[n],import.meta.url),'utf8'));
