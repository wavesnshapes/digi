// digi.directory, the public page: generated from src/ by build.mjs. Edit the sources, not this file.
"use strict";
const $=id=>document.getElementById(id);
const cv=$("cv"), ctx=cv.getContext("2d");
const still=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const CELL=22, OX=(640-24*CELL)/2, TS=24*CELL;
const off=document.createElement("canvas");off.width=off.height=640;const octx=off.getContext("2d");
let cur=null, t0=0, lastDraw=0, nextBlink=0, blinkEnd=0, done=false, lastStatus="";
const P=(x,y,w,h)=>ctx.fillRect(OX+Math.round(x)*CELL,OX+Math.round(y)*CELL,(w||1)*CELL,(h||1)*CELL);
const say=s=>{if(s!==lastStatus){lastStatus=s;$("status").textContent=s}};

// the effects every platform shares (src/fx.js, src/att.js) are put in here by build.mjs
const rp=a=>a[Math.floor(Math.random()*a.length)];

function fx(d,t,k,I,front){
  const h=d.h, ty=d.ti;
  if(ty===0&&!front){
    for(let n=0;n<3;n++){const rad=(t*7+n*5)%15;ctx.fillStyle=`hsla(${h},100%,75%,${(1-rad/15)*I})`;
      for(let s=0;s<48;s++){const a=s/48*Math.PI*2;P(11.5+Math.cos(a)*rad,2+Math.sin(a)*rad*.85)}}
  }else if(ty===1&&front){
    const cnt=6+Math.floor(44*k), step=Math.floor(t*12);
    for(let i=0;i<cnt;i++){ctx.fillStyle=i%3?`hsla(${h},100%,78%,.8)`:"rgba(255,255,255,.85)";P(hsh(i,step)*23,hsh(i+50,step)*23)}
  }else if(ty===2){
    ctx.font=`${Math.round(CELL*1.5)}px ${FONT}`;ctx.textAlign="center";ctx.textBaseline="middle";
    for(let i=0;i<8;i++){const a=t*1.2+i*Math.PI/4, sn=Math.sin(a);if((sn>0)!==front)continue;
      ctx.fillStyle=`hsla(${h},100%,78%,${front?.3+.7*I:.4})`;
      ctx.fillText("01AF#7E9"[(i+Math.floor(k*t*6))%8],OX+(12+Math.cos(a)*(10+k))*CELL,OX+(13+sn*4)*CELL)}
  }else if(ty===3){
    for(let i=0;i<4;i++){const a=t*.9+i*Math.PI/2, sn=Math.sin(a);if((sn>0)!==front)continue;
      const x=11+Math.cos(a)*10.5,y=12+sn*5;ctx.fillStyle=`hsla(${h},90%,${front?62:38}%,${front?.95:.7})`;P(x,y,2,3);
      ctx.fillStyle=`hsla(${h},100%,85%,${.4+.6*I})`;P(x,y,2,1)}
    if(front&&k>.05){ctx.fillStyle=`hsla(${h},100%,80%,${k})`;const st=Math.floor(t*10);
      for(let i=0;i<24;i++)if((i+st)%4<2){P(i,0);P(23-i,23);P(0,23-i);P(23,i)}}
  }else if(ty===4&&front){
    [0,2,20,22].forEach((c,i)=>{const hg=Math.round((2+hsh(i,7)*7)*k);
      if(hg>0){ctx.fillStyle=`hsl(${h},90%,55%)`;P(c,24-hg,2,hg);ctx.fillStyle=`hsl(${h},100%,82%)`;P(c,24-hg,2,1)}
      else{ctx.fillStyle=`hsla(${h},90%,60%,.55)`;P(c,23-((Math.floor(t*5)+i)%2))}});
    if(k>.05){ctx.fillStyle=`hsla(${h},100%,85%,${k})`;P(0,23,24,1)}
  }else if(ty===5){
    const n=k>.1?26:10;
    for(let i=front?0:1;i<n;i+=2){const sp=3+hsh(i,1)*6, y=24-((t*sp+hsh(i,2)*24)%26), x=hsh(i,3)*23+Math.sin(t*2+i);
      ctx.fillStyle=`hsla(${10+hsh(i,4)*40},100%,60%,${(.3+.7*k)*Math.max(.15,y/24)})`;P(x,y)}
  }else if(ty===6&&!front){
    ctx.save();ctx.beginPath();ctx.rect(OX,OX,TS,TS);ctx.clip();
    [-1,1,-2,2].forEach((s,i)=>{if(i>1&&k<.3)return;ctx.globalAlpha=(i>1?.14:.18)+.3*k;ctx.drawImage(off,s*(1+k*3)*CELL,0)});
    ctx.restore();ctx.globalAlpha=1;
  }
}
function fxGlitch(d,t,k){
  const h=d.h, st=Math.floor(t*8);
  for(let b=0;b<3+Math.floor(k*4);b++)if(hsh(b+9,st)<.3+k*.6){ctx.fillStyle=`hsla(${(h+180)%360},100%,60%,.38)`;P(0,hsh(b,st)*23,24,1+Math.floor(hsh(b,3)*2))}
  const n=4+Math.floor(k*26), cols=["#f0f","#0ff","#ff0","#fff"];
  for(let i=0;i<n;i++){ctx.fillStyle=cols[i%4];P(hsh(i,st+3)*22,hsh(i+20,st)*23,2,1)}
}
// Every move and finisher gets its own animation, generated from its name.
// Words in the name choose a pattern family (a storm rains, a wave ripples, a smash stacks blocks);
// names with no known word fall back to a hash. The hash then sets count, direction, shape and tint.
const PATTERNS=["rings","beam","rain","spiral","pillars","slashes","wave","static","stack","grid","dissolve","orbit","zap","sweep","converge","checker","bars","fork","shock"];
const WORDS=[
  [/flood|wave|carrier|hiss|duplex/,"wave"],[/storm|spray|rain|salvo|strike/,"rain"],[/ping|pulse|sound|feedback|loop/,"rings"],
  [/static|panic|white|screen|noise/,"static"],[/rot|decay|leak|dropout|melt|half/,"dissolve"],[/smash|stack|weight|boot|reset/,"stack"],
  [/fork|branch/,"fork"],[/slam|bash|quake|wall/,"shock"],[/claw|bite|slash|cut|shred|scissor|\bedge|clash/,"slashes"],
  [/pointer|cannon|rail|shot|force/,"beam"],[/surge|spike|hit|circuit|overload|short/,"zap"],[/swap|swarm|orbit|dogfight|key/,"orbit"],
  [/hex|overfit|layer|lock|jitter/,"grid"],[/recall|embed|collect|handshake|collapse/,"converge"],[/vector|dream|lucid/,"spiral"],
  [/knowledge|private|clip|out/,"checker"],[/max|bass|warm|rate/,"bars"],[/scan|sweep|kill|switch|total/,"sweep"]
];
function nameHash(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return h>>>0}
function patternFor(name,skip){
  const low=name.toLowerCase();
  if(!skip)for(const w of WORDS)if(w[0].test(low))return w[1];
  const pool=PATTERNS.filter(x=>x!==skip);return pool[nameHash(name+"#")%pool.length];
}
function drawPattern(pat,d,hh,t,k,p,front){
  const r=mulberry32(hh), n=4+Math.floor(r()*6), hue=d.h+(Math.floor(r()*3)-1)*28, spin=r()*6.283, alt=r()<.5, v=hh>>>3, st=Math.floor(t*12);
  const cx=11.5, cy=(d.scr.y0+d.scr.y1)/2, col=(l,a)=>`hsla(${hue},100%,${l}%,${Math.max(0,Math.min(1,a))})`, wh=a=>`rgba(255,255,255,${Math.max(0,Math.min(1,a))})`;
  if(front===(pat==="rings"||pat==="spiral"||pat==="grid"))return;
  if(pat==="rings"){
    for(let j=0;j<1+v%3;j++){const rad=((p*1.3+j*.22)%1)*14;ctx.fillStyle=col(75,k);
      if(alt){const q=Math.round(rad);for(let i=-q;i<=q;i++){P(cx+i,cy-q);P(cx+i,cy+q);P(cx-q,cy+i);P(cx+q,cy+i)}}
      else for(let s=0;s<44;s++){const a=s/44*6.283;P(cx+Math.cos(a)*rad,cy+Math.sin(a)*rad)}}
  }else if(pat==="beam"){
    const th=1+v%3,row=d.scr.y0+1+v%2,len=Math.min(24,p*60);
    for(let j=0;j<th;j++)for(let x=0;x<len;x++){ctx.fillStyle=(x+st+j)%3===0?wh(k):col(70,k);if(alt){P(12+x,row+j);P(11-x,row+j)}else P(d.scr.x1+1+x,row+j)}
  }else if(pat==="rain"){
    const slant=alt?0:(v%2?.5:-.5);
    for(let i=0;i<n+7;i++){const x=Math.floor(r()*30)-3,sp=.8+r(),y=((p*sp*30+r()*24)%28)-2;
      ctx.fillStyle=wh(k);P(x+y*slant,y);ctx.fillStyle=col(65,k*.8);P(x+(y-1)*slant,y-1);ctx.fillStyle=col(50,k*.5);P(x+(y-2)*slant,y-2)}
  }else if(pat==="spiral"){
    const arms=2+v%2;
    for(let q=0;q<26;q++){const a=spin+p*6+q*.28,rad=q*.55*Math.min(1,p*2);ctx.fillStyle=col(60+q,k*(q/26+.3));
      for(let m=0;m<arms;m++)P(cx+Math.cos(a+m*6.283/arms)*rad,cy+Math.sin(a+m*6.283/arms)*rad)}
  }else if(pat==="pillars"){
    for(let i=0;i<n;i++){const c=Math.floor(r()*23),hg=Math.round((3+r()*9)*k);if(hg<1)continue;ctx.fillStyle=col(58,1);P(c,24-hg,1,hg);ctx.fillStyle="#fff";P(c,24-hg)}
  }else if(pat==="slashes"){
    const len=Math.min(24,p*44);
    for(let j=0;j<2+v%3;j++){const o=Math.round(r()*14-7),dir=j%2?1:-1;
      for(let q=0;q<len;q++){ctx.fillStyle=q>len-3?wh(k):col(68,k*(q/len));P(12+o+dir*(q-12),q)}}
  }else if(pat==="wave"){
    const m=1+v%3;
    for(let j=0;j<m;j++){const amp=2+r()*3,fr=.3+r()*.4,y0=cy+(j-(m-1)/2)*5;
      for(let x=0;x<Math.min(24,p*40);x++){const xx=alt?x:23-x;ctx.fillStyle=x%4===0?wh(k):col(70,k);P(xx,y0+Math.sin(x*fr+t*8+j)*amp)}}
  }else if(pat==="static"){
    for(let i=0;i<Math.floor(240*k);i++){ctx.fillStyle=i%3?wh(.55*k):col(70,.7*k);P(hsh(i,st)*24,hsh(i+7,st)*24)}
    ctx.fillStyle=wh(.35*k);P(0,(t*14)%24,24,2);
  }else if(pat==="stack"){
    const fade=p>.85?(1-p)/.15:1;
    for(let i=0;i<Math.min(6,n);i++){const c=1+Math.floor(r()*21),hg=2+Math.floor(r()*5);
      for(let j=0;j<hg;j++){const tj=i*.07+j*.09;if(p<tj)continue;const y=Math.min(23-j,(p-tj)*70-2),landed=y===23-j;
        ctx.fillStyle=landed?col(48+j*6,fade):wh(fade);P(c,y,2,1)}}
  }else if(pat==="grid"){
    const step=3+v%3,reach=p*48;
    for(let x=0;x<24;x++)for(let y=0;y<24;y++){const lx=x%step===0,ly=y%step===0;if(!lx&&!ly)continue;if((alt?x+y:Math.max(x,y))>reach)continue;ctx.fillStyle=lx&&ly?wh(k):col(60,k*.75);P(x,y)}
  }else if(pat==="dissolve"){
    const rise=Math.min(1,p*1.5);
    for(let i=0;i<150;i++){const x=Math.floor(hsh(i,hh%97+1)*24),y=23-Math.floor(hsh(i,hh%89+2)*24*rise);ctx.fillStyle=i%4===0?wh(k):i%2?col(30,k):col(62,k);P(x,y)}
    for(let i=0;i<5;i++){const x=Math.floor(r()*24),len=Math.floor(r()*8*k);ctx.fillStyle=col(55,k);P(x,24-len,1,len)}
  }else if(pat==="orbit"){
    const m=2+v%3,ry=4+v%4;
    for(let i=0;i<m;i++)for(let tr=0;tr<5;tr++){const a=spin+t*7*(alt?1:-1)+i*6.283/m-tr*.16*(alt?1:-1);ctx.fillStyle=tr?col(72-tr*8,k*(1-tr*.2)):wh(k);P(cx+Math.cos(a)*10,cy+3+Math.sin(a)*ry,tr?1:2,tr?1:2)}
  }else if(pat==="zap"){
    for(let j=0;j<2+v%2;j++){const x0=3+r()*18;ctx.fillStyle=wh(k);zig(x0,0,0,2,12,st+j*17);ctx.fillStyle=col(70,k);P(x0-2,23,5,1)}
  }else if(pat==="sweep"){
    const x=alt?p*30-3:26-p*30;
    for(let tr=0;tr<6;tr++){ctx.fillStyle=tr?col(75-tr*7,k*(1-tr/6)):wh(k);P(x-(alt?tr:-tr),0,1,24)}
  }else if(pat==="converge"){
    for(let i=0;i<n+4;i++){const a=spin+i*6.283/(n+4);for(let tr=0;tr<3;tr++){const rad=(1-Math.min(1,p*1.25))*15+tr;ctx.fillStyle=tr?col(70-tr*12,k*(1-tr*.3)):wh(k);P(cx+Math.cos(a)*rad,cy+Math.sin(a)*rad*.9)}}
    if(p>.8){const q=Math.round((p-.8)*40);ctx.fillStyle=wh(1-(p-.8)*5);for(let i=-q;i<=q;i++){P(cx+i,cy-q);P(cx+i,cy+q);P(cx-q,cy+i);P(cx+q,cy+i)}}
  }else if(pat==="checker"){
    const edge=p*62;
    for(let x=0;x<24;x++)for(let y=0;y<24;y++){const s2=alt?x+y:x+23-y;if(s2<edge&&s2>edge-12&&(x+y)%2===0){ctx.fillStyle=s2>edge-2?wh(k):col(62,k*.8);P(x,y)}}
  }else if(pat==="bars"){
    for(let i=0;i<12;i++){const hg=Math.round((.25+.75*Math.abs(Math.sin(t*9+i*1.3+spin)))*k*12);if(hg<1)continue;ctx.fillStyle=col(i%2?55:66,.9);P(i*2,24-hg,2,hg);ctx.fillStyle="#fff";P(i*2,24-hg,2,1)}
  }else if(pat==="fork"){
    const pts=[];
    (function grow(x,y,dir,depth){const len=3+Math.floor(r()*3);for(let q=0;q<len;q++){y-=1;x+=dir*.6;pts.push([x,y,depth])}
      if(depth<3&&y>1){grow(x,y,dir-1,depth+1);grow(x,y,dir+1,depth+1)}})(cx,24,0,0);
    const show=Math.floor(Math.min(1,p*1.6)*pts.length);
    for(let i=0;i<show;i++){ctx.fillStyle=i>show-4?wh(k):col(55+pts[i][2]*8,k);P(pts[i][0],pts[i][1])}
  }else if(pat==="shock"){
    const off=p*14;
    [-1,1].forEach(sd=>{for(let q=0;q<4;q++){const x=cx+sd*(off-q*1.3);if(sd*(x-cx)<0)continue;const hg=Math.max(1,4-q);ctx.fillStyle=q?col(65-q*8,k):wh(k);P(x,24-hg,1,hg)}
      for(let i=0;i<5;i++){const x=cx+sd*r()*off;ctx.fillStyle=col(50,k*.7);P(x,22-Math.floor(r()*3*k))}});
    ctx.fillStyle=col(70,k*.6);P(0,23,24,1);
  }
}
function fxMove(d,pl,t,k,p,front){
  const hh=nameHash(pl.name), big=pl.kind==="fin", pat=patternFor(pl.name);
  drawPattern(pat,d,hh,t,k,p,front);
  // finishers layer a second, different pattern over the first
  if(big)drawPattern(patternFor(pl.name,pat),d,hh>>>5,t,k*.8,p,front);
  if(front&&pl.att)fxAtt(d,pl.att,t,k,Math.max(.28,k),true);
  if(front&&big&&k>.8){ctx.fillStyle=`rgba(255,255,255,${(k-.8)*1.6})`;for(let y=0;y<24;y++)for(let x=y%2;x<24;x+=2)P(x,y)}
}



function zig(x,y,drift,dy,steps,sd){for(let s=0;s<steps;s++){P(x,y);x+=(hsh(s,sd)-.5)*3+drift;y+=dy}}
// each attachment has its own skill effect
function fxAtt(d,a,t,k,I,front){
  const h=d.h, g=d.geo, st=Math.floor(t*9);
  if(a==="blade"||a==="double blades"){
    if(!front)return;
    (a==="blade"?[1]:[1,-1]).forEach(sd=>{
      const cx=sd>0?g.hand.x:23-g.hand.x, cy=g.hand.y;
      if(k>.05){const sweep=-2.5+k*2.7;
        for(let j=0;j<24;j++){const ang=sweep-j*.07;ctx.fillStyle=`hsla(${h},100%,${92-j*1.6}%,${k*(1-j/24)})`;
          P(cx+sd*Math.cos(ang)*9,cy+Math.sin(ang)*9);if(j<11)P(cx+sd*Math.cos(ang)*8,cy+Math.sin(ang)*8)}
      }else{const i=Math.floor(t*6)%16;if(i<7){ctx.fillStyle="#fff";P(cx+sd*(1+i),cy-i)}}
    });
    if(a==="double blades"&&k>.7){ctx.fillStyle=`rgba(255,255,255,${(k-.7)*3.3})`;for(let i=-7;i<=7;i++){P(11.5+i,11+i);P(11.5+i,11-i)}}
  }else if(a==="cannon"&&front){
    const my=g.hb+1;
    if(k>.05){ctx.fillStyle=`hsla(${h},100%,85%,${k})`;P(23,my,4,1);
      const rad=Math.round(k*3);ctx.fillStyle=`rgba(255,255,255,${k})`;
      for(let dx=-rad;dx<=rad;dx++)for(let dy=-rad;dy<=rad;dy++)if(Math.abs(dx)+Math.abs(dy)===rad)P(22+dx,my+dy)}
    else if(Math.floor(t*3)%2){ctx.fillStyle="#fff";P(22,my)}
  }else if(a==="shield"&&front){
    const sx=23-g.hand.x-1, sy=g.hand.y, rad=1+Math.floor((t*6)%6);
    ctx.fillStyle=`hsla(${h},100%,80%,${I*(1-rad/7)})`;
    for(let i=-rad;i<=rad;i++){P(sx+i,sy-rad);P(sx+i,sy+rad);P(sx-rad,sy+i);P(sx+rad,sy+i)}
    if(k>.05){ctx.fillStyle=`hsla(${h},100%,80%,${k})`;const s2=Math.floor(t*10);
      for(let i=0;i<24;i++)if((i+s2)%4<2){P(i,0);P(23-i,23);P(0,23-i);P(23,i)}}
  }else if(a==="speakers"&&!front){
    [4,19].forEach(cx=>{for(let n=0;n<2;n++){const rad=(t*6+n*4.5)%9;ctx.fillStyle=`hsla(${h},100%,75%,${(1-rad/9)*I})`;
      for(let s=0;s<32;s++){const an=s/32*Math.PI*2;P(cx+Math.cos(an)*rad,g.tt+.5+Math.sin(an)*rad)}}});
  }else if(a==="drone"&&front){
    if(k>.1){ctx.fillStyle=`rgba(255,255,255,${k})`;zig(1,g.ao+8,1.4,1.1,13,st)}
    else if(Math.floor(t*4)%2){ctx.fillStyle=`hsla(${h},100%,80%,.8)`;P(1,g.ao+9);P(1,g.ao+11)}
  }else if(a==="cables"&&front){
    const n=2+Math.floor(k*10);
    [12+g.hx,11-g.hx].forEach((cx,b)=>{
      for(let i=0;i<n;i++){ctx.fillStyle=i%2?"#fff":`hsl(${h},100%,78%)`;P(cx+(hsh(i,st+b)-.5)*5,g.hb-2+(hsh(i+30,st+b)-.5)*5)}
      if(k>.1){ctx.fillStyle=`rgba(255,255,255,${k})`;zig(cx,g.hb,b?-.3:.3,1.5,9,st+b*7)}});
  }
}



/* ---------- speech ---------- */
let linked=false, speech=null, nextTalk=0, wx=WEATHER[0];
let play=null, queue=[], nextAuto=0, autoIdx=0, rowEls=[];
function markRow(pl){rowEls.forEach(e=>e.el.classList.toggle("on",!!pl&&e.name===pl.name))}
const cityName=()=>{try{const z=Intl.DateTimeFormat().resolvedOptions().timeZone||"";const c=z.split("/").pop().replace(/_/g," ");return c&&c!=="UTC"?c:""}catch(e){return ""}};
const clock=()=>{const n=new Date(),h=n.getHours(),m=n.getMinutes();return {h,text:`${h%12||12}${m?":"+String(m).padStart(2,"0"):""}${h<12?"am":"pm"}`}};
function worldLines(){
  const c=clock(), city=cityName(), at=city?" in {city}":"", out=wx.l.slice();
  out.push("!"+wx.y);
  if(c.h<5)out.push("its {time} and you are still awake. respect","its {time}. even the routers are asleep");
  else if(c.h<12)out.push("good morning"+(city?" {city}":"")+". i have been awake for 0.3 seconds","its {time}. too early for combat");
  else if(c.h<18)out.push("its {time}"+at+" and i have accomplished nothing","afternoon slump. my refresh rate is dropping");
  else out.push("its {time}"+at+". prime scrolling hours","evening already. who took the daylight");
  out.push("saw the headlines. humans are doing human things again");
  return out;
}
function selfLines(d){
  let lo=0,hi=0;d.stats.forEach((v,i)=>{if(v<d.stats[lo])lo=i;if(v>d.stats[hi])hi=i});
  const out=[`my ${STATS[lo].toLowerCase()} is ${d.stats[lo]}. we dont talk about it`,`${STATS[hi].toLowerCase()} of ${d.stats[hi]}. yes i am bragging`,
    "{rival} thinks they can take my {move}. cute",`i am ${d.rar===1||d.rar===3?"an":"a"} ${RARITY[d.rar].toLowerCase()} ${d.type.toLowerCase()} type and i will not be taking questions`,"!{rival} i know you can hear me","i am {name}. remember it"];
  if(d.ups.length)out.push(`have you seen my ${d.ups[0]}. look at it`,`nobody else here has ${d.ups[0]==="double blades"||d.ups[0]==="speakers"||d.ups[0]==="cables"?"":"a "}${d.ups[0]} like mine`);
  return out;
}
// Stand-in for the model. Not linked: one stock phrase. Linked: a scripted line built from tendencies, world and self.
function compose(d){
  if(!linked){const b=rp(d.bank);return {text:phrase(b),loud:b[0]==="!"}}
  const tk=rp(d.tend), T=tk==="terminally online"?MEME:TEND[tk], roll=Math.random();
  let s = roll<.13?"!"+T.y : roll<.5?rp(T.l) : roll<.78?rp(worldLines()) : rp(selfLines(d));
  const loud=s[0]==="!"; if(loud)s=s.slice(1);
  const rival=rp(SYL)+rp(END);
  s=s.replace("{rival}",rival[0].toUpperCase()+rival.slice(1)).replace("{name}",d.name).replace("{move}",rp(d.moves)[0]).replace("{city}",cityName()).replace("{time}",clock().text);
  return {text:loud?s.toUpperCase():s,loud};
}
function worldCell(){
  const c=cityName();
  $("world").textContent=linked?`World: ${clock().text}${c?", "+c:""}, ${wx.label} (weather is made up)`:"World: off until a model is linked";
}

function frame(now){
  requestAnimationFrame(frame);
  if(!cur)return;
  if(now-lastDraw<(done?80:30))return;
  lastDraw=now;
  const d=cur, t=still?1.1:now/1000;
  const rev=still?H:Math.min(H,(now-t0)/700*H);
  if(rev>=H)done=true;

  // a play is one move, skill or finisher animation. clicks queue them; left alone, a digi cycles through everything it has
  // after a play, the digi goes back to idling for a good while before autoplay picks the next one
  if(play&&now-play.t0>play.dur){play=null;nextAuto=now+9000+Math.random()*6000}
  if(done&&!play){
    let nx=null;
    if(queue.length)nx=queue.shift();
    else if(d.seq&&d.seq.length&&!still&&now>nextAuto){queue=d.seq[autoIdx++%d.seq.length].slice();nx=queue.shift()}
    if(nx){play=Object.assign({},nx,{t0:now});markRow(play);speech=linked?{text:(play.name+"!").toUpperCase(),loud:true,t0:now}:null}
  }
  const pp=play?Math.min(1,(now-play.t0)/play.dur):0, k=play?Math.sin(pp*Math.PI):0;
  const I=Math.max(.28,k), casting=k>.15;
  if(done){
    if(speech&&(speech.done||(still&&now-speech.t0>3500))){speech=null;nextTalk=now+(linked?1500+Math.random()*2500:3500+Math.random()*4500)}
    if(!speech&&!play&&now>nextTalk){const c=compose(d);speech={text:c.text,loud:c.loud,t0:now}}
    if(speech)speech.off=(now-speech.t0)*.17;
  }
  const verb=play?(play.kind==="move"?"uses":play.kind==="fin"?"lands":"casts"):"";
  say(!done?`Receiving digi ${Math.round(rev/H*100)}%`:play?`${d.name} ${verb} ${play.name}`:speech?`${d.name}: ${speech.text}`:linked?`${d.name} is thinking`:`No model linked. ${d.name} only knows ${d.bank.length} stock phrases`);
  if(!play)markRow(null);

  const air=true;
  const bob=still?0:Math.round(Math.sin(t*(air?2.2:3))*(air?1.2:.5))*CELL*.5;
  if(now>nextBlink){blinkEnd=now+140;nextBlink=now+2200+Math.random()*3600}
  let face=d.face;
  if(casting||(speech&&speech.loud))face={line:d.face.line,eyes:[">","<"],mouth:d.face.line?"皿":"[皿]",brow:["\\","/"],cheek:null};
  else if(!still&&now<blinkEnd)face=Object.assign({},d.face,{eyes:["-","-"]});
  if(d.rar===4&&!still&&Math.random()<.3){const g="▓░▒█#?%&"[Math.floor(Math.random()*8)];face=Object.assign({},face,Math.random()<.5?{mouth:g}:{eyes:[g,face.eyes[1]]})}
  const sg=still?null:smallGlitch(d,t);face=glitchFace(face,sg);
  let shift=null;
  if(d.rar===4&&!still&&Math.random()<.22){shift={};const y=3+Math.floor(Math.random()*17),s=Math.random()<.5?-1:1;for(let i=0;i<3;i++)shift[y+i]=s}

  octx.clearRect(0,0,640,640);
  paint(octx,d,{cell:CELL,ox:OX,oy:OX+bob,ab:3+(d.rar===4?k*5:0),rev,face,say:speech&&!still?speech:null,pulse:still?.3:Math.max(k,(Math.sin(t*4)+1)/4),shift,flick:!still,gl:sg?sg.row:-1});

  ctx.clearRect(0,0,640,640);
  ctx.fillStyle=`hsla(${d.h},90%,55%,${.12})`;
  ctx.beginPath();ctx.ellipse(320,OX+TS+4,TS*.34,CELL*.6,0,0,Math.PI*2);ctx.fill();
  const cast=front=>{
    if(!done)return;
    const is=(kind,key)=>play&&play.kind===kind&&(key===undefined||play.key===key);
    if(d.rar>=2)d.ups.forEach(a=>{const kk=is("att",a)?k:0;fxAtt(d,a,t,kk,Math.max(.28,kk),front)});
    if(d.rar>=3){const kk=is("aura")?k:0;fx(d,t,kk,Math.max(.28,kk),front)}
    if(d.rar===4&&front)fxGlitch(d,t,is("glitch")?k:0);
    if(play&&(play.kind==="move"||play.kind==="fin"))fxMove(d,play,t,k,pp,front);
  };
  cast(false);
  ctx.save();ctx.beginPath();ctx.rect(OX,OX,TS,TS);ctx.clip();
  // still arriving: static, only on the part of the screen that has not arrived yet
  if(rev<H){const s=d.scr;ctx.fillStyle="rgba(255,255,255,.16)";for(let y=Math.max(s.y0,Math.floor(rev)+1);y<=s.y1;y++)for(let x=s.x0;x<=s.x1;x++)if(Math.random()<.12)ctx.fillRect(OX+x*CELL,OX+bob+y*CELL,CELL,CELL)}
  ctx.drawImage(off,0,0);
  ctx.restore();
  cast(true);
}

/* ---------- page ---------- */
// two kinds of digi can be shown: a spawned one from the full generator, or a free one from the basic layers
let tier="spawned";
const lists={spawned:[],free:[]}, KEYS={spawned:"digi.recent",free:"digi.recent.free"};
const make=(seed,tr)=>(tr||tier)==="free"?makeFreeDigi(seed>>>0):makeDigi(seed>>>0);
let recent=lists.spawned, count=0;
const STARS=["","*","***","****","******"];
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};

function thumb(d){
  const b=el("button","","thumb");
  b.type="button";b.title=d.name;
  b.setAttribute("aria-label",`Show ${d.name}, ${RARITY[d.rar]} ${d.type} type`);
  if(cur&&d.seed===cur.seed)b.setAttribute("aria-current","true");
  const c=document.createElement("canvas");c.width=c.height=144;
  const sp=document.createElement("canvas");sp.width=sp.height=144;
  paint(sp.getContext("2d"),d,{cell:6,ox:0,oy:0,ab:0});
  c.getContext("2d").drawImage(sp,0,0);
  b.appendChild(c);
  // rating plate: one star uncommon, three rare, four epic, six for glitched
  const st=el("span",STARS[d.rar],"stars r"+d.rar);st.setAttribute("aria-hidden","true");b.appendChild(st);
  b.addEventListener("click",()=>show(d.seed,false));
  return b;
}
function drawRecent(){
  const box=$("recent");box.textContent="";
  recent.forEach(s=>box.appendChild(thumb(cur&&s===cur.seed?cur:make(s))));
}

function show(seed,fresh,want){
  if(want&&want!==tier){tier=want;recent=lists[tier];$(tier==="free"?"tierF":"tierS").checked=true;coolEnd=0;tick()}
  const d=make(seed);
  cur=d;done=false;t0=performance.now();nextBlink=t0+2500;
  speech=null;nextTalk=t0+1500;wx=rp(WEATHER);
  play=null;queue=[];nextAuto=t0+6000;autoIdx=0;rowEls=[];
  const ro=$("readout");
  ro.style.setProperty("--p",`hsl(${d.h} 95% 78%)`);
  ro.style.setProperty("--pd",`hsl(${d.h} 45% 60%)`);
  ro.style.setProperty("--gl",`hsl(${d.h} 100% 60% / .55)`);
  ro.style.setProperty("--bg",`hsl(${d.h} 60% 10%)`);

  $("token").textContent=d.free?"FREE DIGI":`DIGI#${d.token}`;
  const rt=$("rate");rt.textContent=STARS[d.rar];rt.className="rate r"+d.rar;rt.setAttribute("aria-label",RARITY[d.rar]);
  const nm=$("name");nm.textContent=d.name;nm.classList.toggle("glitch",d.rar===4);
  $("kind").textContent=`${RARITY[d.rar]} ${d.type} type`+(d.free?", free":"");
  $("stats").innerHTML=STATS.map((s,i)=>{const on=Math.round(d.stats[i]/10);let segs="";for(let k=0;k<10;k++)segs+=k<on?'<i class="on"></i>':"<i></i>";return `<dt>${s}</dt><dd class="meter" aria-hidden="true">${segs}</dd><dd>${d.stats[i]}</dd>`}).join("");
  const movePlay=n=>{const u=d.ups.find(x=>ATT[x].move===n);return {kind:"move",name:n,dur:1500,att:u||null}};
  const rowBtn=(name,col,onPlay)=>{const b=el("button","","row"+(col?" col":""));b.type="button";b.addEventListener("click",onPlay);rowEls.push({el:b,name});return b};
  const mv=$("moves");mv.textContent="";
  d.moves.forEach(m=>{const li=el("li"),b=rowBtn(m[0],false,()=>{queue=[movePlay(m[0])];play=null});
    b.appendChild(el("span","> "+m[0]));b.appendChild(el("span","Power "+m[1]));li.appendChild(b);mv.appendChild(li)});
  d.auto=d.skills.map((k,i)=>i<d.ups.length?{kind:"att",key:d.ups[i],name:k.n,dur:1800}:k.n.endsWith(" aura")?{kind:"aura",name:k.n,dur:2400}:{kind:"glitch",name:k.n,dur:2000});

  const td=$("tend");td.textContent="";d.tend.forEach(t=>td.appendChild(el("li",t[0].toUpperCase()+t.slice(1)+(t==="terminally online"?", 5% have this":""))));
  $("sp").textContent=buildPrompt(d);$("copy").textContent="Copy seed prompt";worldCell();
  const adv=$("adv");adv.textContent="";
  if(d.skills.length){
    adv.appendChild(el("h2",(d.skills.length>1?"Skills":"Skill")+". Select to play","h"));
    const sl=el("ul","","combos");
    d.skills.forEach((k,i)=>{const li=el("li"),b=rowBtn(k.n,true,()=>{queue=[d.auto[i]];play=null}),sp=el("span");
      sp.appendChild(el("b","> "+k.n));sp.appendChild(document.createTextNode(": "+k.d));b.appendChild(sp);li.appendChild(b);sl.appendChild(li)});
    adv.appendChild(sl);
    adv.appendChild(el("h2",(d.combos.length>1?"Combos":"Combo")+". Select to play the chain","h"));
    const ul=el("ul","","combos");
    d.combos.forEach(c=>{const li=el("li"),b=rowBtn(c.n,true,()=>{queue=c.steps.map(movePlay).concat([{kind:"fin",name:c.n,dur:1900}]);play=null});
      b.appendChild(el("span","> "+c.seq));const res=el("span","","res");res.appendChild(el("b",c.n));res.appendChild(document.createTextNode(", "+c.d));b.appendChild(res);li.appendChild(b);ul.appendChild(li)});
    adv.appendChild(ul);
  }else adv.appendChild(el("p","No skill or combos. Those start at Rare.","none"));

  // autoplay order: every move, then every skill, then every combo chain
  d.seq=d.moves.map(m=>[movePlay(m[0])]).concat(d.auto.map(a=>[a]),d.combos.map(c=>c.steps.map(movePlay).concat([{kind:"fin",name:c.n,dur:1900}])));
  const tr=$("traits");tr.textContent="";
  d.traits.forEach(t=>tr.appendChild(el("li",t[1]===null?t[0]:`${t[0]}: ${t[1]}`)));
  const rr=$("rare"), pct=v=>{const x=v*100;return (x>=10?Math.round(x):x.toFixed(1))+"%"};rr.textContent="";
  if(d.free){
    // a free digi is picked from the short lists in FREE, so what it shows here is what it is limited to
    $("rareh").textContent="What a free digi is built from";
    const tot=FREE.rarity.reduce((a,b)=>a+b,0);
    [`${RARITY[d.rar]} ${pct(FREE.rarity[d.rar]/tot)}`,`${FREE.frames.length} of ${PLANS.length} frames`,"Slim and cube heads",`${FREE.antennas.length} of ${Object.keys(ANT_BOOST).length} antennas`,
     `${FREE.upgrades.length} of ${Object.keys(ATT).length} attachments, on a Rare only`,"Plain casing colours","Never Epic or Glitched","Stays at the AI stage"].forEach(x=>rr.appendChild(el("li",x)));
  }else{
    $("rareh").textContent="How rare its looks are";
    const lo=lookOdds(d);
    lo.rows.forEach(x=>rr.appendChild(el("li",`${x[0]} ${pct(x[1])}`)));
    rr.appendChild(el("li","Face: 1 of 45,000"));
    rr.appendChild(el("li",`This combination: 1 in ${Math.round(1/lo.combo).toLocaleString("en-US")}`));
  }
  $("match").textContent=`Beats ${d.beats} types. Weak to ${d.weak} types.`;
  $("seed").textContent=d.hex;
  cv.setAttribute("aria-label",`Pixel sprite of ${d.name}, a screen-headed entity with the face ${d.faceText}`);
  $("say").textContent=`${d.name}, ${RARITY[d.rar]} ${d.type} type`;

  if(fresh){
    count++;$("count").textContent=String(count).padStart(6,"0");
    if(d.rar>=2)startCool();else{coolEnd=0;tick()}
  }
  recent=lists[tier]=[d.seed].concat(recent.filter(s=>s!==d.seed)).slice(0,24);
  try{localStorage.setItem(KEYS[tier],JSON.stringify(recent))}catch(e){}
  $("recentl").textContent=(d.free?"Free digis":"Spawned digis")+" you generated lately, saved in this browser";
  drawRecent();
  const h=(d.free?"free-":"digi-")+d.hex;
  try{if(location.hash!=="#"+h)location.hash=h}catch(e){}
}

function newSeed(){
  try{const a=new Uint32Array(1);crypto.getRandomValues(a);return a[0]}catch(e){return Math.floor(Math.random()*4294967296)}
}
// a shared link: #digi-<seed> is a spawned digi, #free-<seed> a free one
function fromHash(){const m=/^#(digi|free)-([0-9a-f]{8})$/.exec(location.hash||"");return m?{seed:parseInt(m[2],16),tier:m[1]==="free"?"free":"spawned"}:null}

// Rare and above: the generate button cools down for 10 seconds, and clicking it early asks first
const GEN="Generate another digi";
let coolEnd=0, coolTimer=null;
function tick(){
  const left=Math.ceil((coolEnd-Date.now())/1000), b=$("gen");
  if(coolEnd&&left>0)b.textContent=`${GEN} (${left})`;
  else{b.textContent=GEN;coolEnd=0;clearInterval(coolTimer);coolTimer=null}
}
function startCool(){coolEnd=Date.now()+10000;clearInterval(coolTimer);coolTimer=setInterval(tick,250);tick()}
const ask=$("ask");
function openAsk(){
  const r=RARITY[cur.rar];
  $("askt").textContent=`${r} digi`;
  $("askd").textContent=`You got ${r==="Epic"?"an":"a"} ${r}: ${cur.name}. Are you sure you want to draw a new one? It stays in your recently generated list.`;
  ask.hidden=false;$("yes").focus();
}
function closeAsk(yes){ask.hidden=true;if(yes)show(newSeed(),true);$("gen").focus()}
$("gen").addEventListener("click",()=>{if(cur&&cur.rar>=2&&Date.now()<coolEnd)openAsk();else show(newSeed(),true)});
$("yes").addEventListener("click",()=>closeAsk(true));
$("no").addEventListener("click",()=>closeAsk(false));
ask.addEventListener("click",e=>{if(e.target===ask)closeAsk(false)});
const concept=$("concept");
function closeConcept(){concept.hidden=true;$("conceptbtn").focus()}
$("conceptbtn").addEventListener("click",()=>{concept.hidden=false;$("pitch").scrollTop=0;$("conclose").focus()});
$("conclose").addEventListener("click",closeConcept);
concept.addEventListener("click",e=>{if(e.target===concept)closeConcept()});
document.addEventListener("keydown",e=>{
  if(!concept.hidden){
    if(e.key==="Escape"){e.preventDefault();closeConcept()}
    else if(e.key==="Tab"){const f=[...concept.querySelectorAll("#pitch,a,button")],i=f.indexOf(document.activeElement);e.preventDefault();f[(i+(e.shiftKey?f.length-1:1))%f.length].focus()}
    return;
  }
  if(ask.hidden)return;
  if(e.key==="Enter"||e.key===" "||e.key==="Spacebar"){e.preventDefault();closeAsk(true)}
  else if(e.key==="Escape"){e.preventDefault();closeAsk(false)}
  else if(e.key==="Tab"){e.preventDefault();(document.activeElement===$("yes")?$("no"):$("yes")).focus()}
});
$("talk").addEventListener("click",()=>{speech=null;nextTalk=0});
$("mint").addEventListener("click",()=>{const w=$("mintwrap");w.classList.add("show");setTimeout(()=>w.classList.remove("show"),1800)});
$("link").addEventListener("change",e=>{linked=e.target.checked;speech=null;nextTalk=0;worldCell()});
$("copy").addEventListener("click",()=>{
  const b=$("copy"), fail=()=>{b.textContent="Select the text above and copy it"};
  try{navigator.clipboard.writeText($("sp").textContent).then(()=>{b.textContent="Copied"},fail)}catch(e){fail()}
});
window.addEventListener("hashchange",()=>{const s=fromHash();if(s&&(!cur||s.seed!==cur.seed||s.tier!==tier))show(s.seed,false,s.tier)});
// switching kind brings back the last one of that kind, or draws a first one
document.querySelectorAll('input[name="tier"]').forEach(r=>r.addEventListener("change",()=>{if(!r.checked||r.value===tier)return;const l=lists[r.value];if(l.length)show(l[0],false,r.value);else show(newSeed(),true,r.value)}));

// tiled star wallpaper
(function(){
  const s=128,dp=Math.min(2,window.devicePixelRatio||1),c=document.createElement("canvas");c.width=c.height=s*dp;
  const x=c.getContext("2d"),r=mulberry32(1997),cols=["#ffffff","#ffe66b","#8fe9ff","#ff9be6"];
  for(let i=0;i<28;i++){x.fillStyle=cols[Math.floor(r()*4)];x.globalAlpha=.3+r()*.7;const px=Math.floor(r()*s)*dp,py=Math.floor(r()*s)*dp;
    if(r()<.14){x.fillRect(px-dp,py,3*dp,dp);x.fillRect(px,py-dp,dp,3*dp)}else x.fillRect(px,py,dp,dp)}
  try{document.body.style.backgroundImage=`url(${c.toDataURL()})`;document.body.style.backgroundSize=s+"px"}catch(e){}
})();

// recents live in this browser only
for(const k in KEYS)try{const saved=JSON.parse(localStorage.getItem(KEYS[k])||"[]");if(Array.isArray(saved))lists[k]=saved.filter(n=>Number.isInteger(n)&&n>=0&&n<=4294967295).slice(0,24)}catch(e){}
recent=lists[tier];
// glitched ratings look normal most of the time, then break for a moment
if(!still){
  let burstEnd=0, nextBurst=Date.now()+1500;
  setInterval(()=>{
    const now=Date.now();
    if(now>nextBurst){burstEnd=now+350+Math.random()*500;nextBurst=burstEnd+1800+Math.random()*4200}
    const on=now<burstEnd;
    document.querySelectorAll(".stars.r4,.rate.r4").forEach(e=>{
      if(on){
        const g="^%#@&?!$§¤※◆▓░▒█", a=STARS[4].split(""), n=1+Math.floor(Math.random()*4);
        for(let i=0;i<n;i++)a[Math.floor(Math.random()*a.length)]=g[Math.floor(Math.random()*g.length)];
        e.textContent=a.join("");e.classList.add("gl");
      }else if(e.classList.contains("gl")){e.textContent=STARS[4];e.classList.remove("gl")}
    });
  },120);
}
const first=fromHash();
if(first)show(first.seed,true,first.tier);else show(newSeed(),true);
requestAnimationFrame(frame);
try{document.fonts.load("32px DotGothic16","●ω皿").then(drawRecent)}catch(e){}
