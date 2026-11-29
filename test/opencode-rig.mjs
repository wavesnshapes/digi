// Runs the built OpenCode terminal plugin (opencode/tui.ts) with stand-ins for OpenCode and its terminal renderer.
// Nothing here is the real host: it shows what the plugin does with the calls it makes, not how OpenCode draws it.
import {repo} from './core.mjs';

export function rig({saved,answers=[],modelText='nice try. i saw that',fetchFn,options={}}={}){
  const text=repo('opencode/tui.ts');
  const body=text.split('\n').filter(l=>!/^import /.test(l)).join('\n').replace('export default Plugin.define(','return Plugin.define(');
  const timers=[], net=[], toasts=[], alerts=[], prompts=[], selects=[], cells=[];
  const fetchStub=fetchFn||(async(...a)=>{net.push(a);throw new Error('no network in this test')});
  class BoxRenderable{constructor(r,o){Object.assign(this,o);this.x=o.left;this.y=o.top;this.visible=true;this.renders=0}requestRender(){this.renders++}destroy(){}}
  const RGBA={fromInts:(r,g,b,a)=>({r,g,b,a}),fromHex:h=>({hex:h})};
  const Plugin={define:d=>d};
  const def=new Function('Plugin','BoxRenderable','RGBA','setInterval','clearInterval','fetch','XMLHttpRequest','WebSocket',body)(
    Plugin,BoxRenderable,RGBA,(fn,ms)=>{timers.push({fn,ms});return timers.length},()=>{},
    (...a)=>{net.push(a);return fetchStub(...a)},function(){net.push(['xhr']);throw new Error('no network')},function(){net.push(['ws']);throw new Error('no network')});
  const stores={};
  const store=(key,{initial})=>{const v=stores[key]=Object.assign({},initial,saved&&saved[key]);return [v,async fn=>{fn(v)}]};
  let fb=null, layer=null, listener=null;
  const queue=answers.slice();
  const context={
    renderer:{width:120,height:40,root:{add(b){fb=b},remove(){}}},
    ui:{toast:{show:t=>toasts.push(t)},model:{current:()=>({modelID:'m',providerID:'p'})},
      dialog:{select:async o=>{selects.push(o);return queue.shift()},alert:async o=>{alerts.push(o)},prompt:async o=>{prompts.push(o);return queue.shift()}}},
    storage:{store,memory:store},
    options,
    client:{experimental:{generate:{text:async req=>{prompts.push(req);return {text:modelText}}}}},
    data:{listen(fn){listener=fn;return ()=>{}}},
    keymap:{layer(fn){layer=fn()}},
  };
  const dispose=def.setup(context);
  const buffer={setCell(x,y,ch,fg,bg){cells.push([x,y,ch,fg,bg])},setCellWithAlphaBlending(x,y,ch,fg,bg){cells.push([x,y,ch,fg,bg])},drawText(t,x,y,fg,bg){cells.push([x,y,t,fg,bg])}};
  return {
    def,stores,store:stores.digi,net,toasts,alerts,prompts,selects,cells,context,
    get fb(){return fb},
    tick(n=1){for(let i=0;i<n;i++)timers.forEach(t=>t.fn())},
    paint(){cells.length=0;fb.renderAfter.call(fb,buffer);return cells},
    run(id,arg){const c=layer.commands.find(c=>c.id===id);return c.run(arg)},
    event(type,data){listener({details:{type,data}})},
    click(){const e={button:0,x:fb.x+16,y:fb.y+6,stopPropagation(){},preventDefault(){}};fb.onMouseDown(e);fb.onMouseUp(e)},
    queue,dispose,
  };
}
export const settle=()=>new Promise(r=>setTimeout(r,5));
