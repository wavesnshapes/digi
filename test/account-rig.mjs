// The account layer against the real digi.directory service: directory/src/app.js with its real database and a
// stand-in Ethereum node (directory/test/helpers.js). No socket is opened: requests go straight into the app.
import {rig as service,wallet} from '../directory/test/helpers.js';
import {load} from './core.mjs';
export {wallet};
export const core=load();

// one platform install: its saved text, its clock (the service's), and a record of everything it sent
export function install(t,platform='opencode-terminal',box={text:''}){
  const sent=[], state={down:false,changes:0};
  const host={
    platform, now:()=>t.clock.ms,
    load:()=>box.text, save:x=>{box.text=x}, changed:()=>{state.changes++},
    async send(method,url,headers,body){
      sent.push({method,url,headers,body});
      if(state.down)throw new Error('unreachable');
      const res=await t.app.handle(new Request(url,{method,headers:Object.assign({'cf-connecting-ip':'10.9.'+(sent.length>>8)+'.'+(sent.length&255)},headers),body}));
      return {status:res.status,text:await res.text()};
    },
  };
  return {acct:core.makeAccount(host),sent,state,box,host};
}
// an owner signed in on digi.directory who approves whatever code a platform shows
export async function world(config){
  const t=await service(config), w=wallet(1), s=await t.signIn(w);
  const approve=code=>t.call('POST','/pair/approve',{cookie:s.cookie,body:{user_code:code}});
  const pair=async i=>{const p=await i.acct.pairStart();await approve(p.user_code);t.tick(6);return i.acct.pairPoll()};
  return {t,w,s,approve,pair};
}
