// Writes the golden files. Run it only when you mean to change what a seed gives:
//   node test/golden.mjs            writes any file that is not frozen
//   node test/golden.mjs --freeze   also marks generator version 1 frozen. After that its file is never written again:
//                                   a change to the generator is a new version with its own file
import {writeFileSync,existsSync} from 'node:fs';
import {load,vectors,prompts,golden,FILES} from './core.mjs';
const core=load(), freeze=process.argv.includes('--freeze');
const put=(n,o)=>{writeFileSync(new URL(FILES[n],import.meta.url),JSON.stringify(o,null,1)+'\n');console.log('wrote test/'+FILES[n])};
const gen=(n,version,make,note,final=freeze)=>{
  if(existsSync(new URL(FILES[n],import.meta.url))&&golden(n).frozen){console.log('test/'+FILES[n]+' is frozen, left alone');return}
  put(n,Object.assign({note,version,frozen:final},vectors(core,make)));
};
gen('spawned',core.GEN_VERSION,core.makeDigi,'Generator version 1: sha256 of every field of makeDigi(seed). If this fails, a spawned digi changed. Do not rewrite this file, undo the change.');
gen('free',core.FREE_VERSION,core.makeFreeDigi,'Free tier generator: sha256 of every field of makeFreeDigi(seed). Not frozen until the free rarity cap is confirmed.',false);
put('prompts',{note:'Seed prompts in full. Wording may change, but only on purpose: rebuild with node test/golden.mjs and read the diff.',prompts:prompts(core)});
