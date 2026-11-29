// The free tier: basic layers only. A digi nobody has spawned is made here, with its own tables, so nothing in this
// file can change what makeDigi gives for a seed. Every list a free digi is picked from is in FREE.
// A free digi rolls Common, Uncommon or Rare, never Epic or Glitched, and a Rare one gets one upgrade from a short list.
// Editing FREE changes every free digi, so test/golden/free-v1.json locks it like the main generator.
const FREE_VERSION = 1;
const FREE = {
  salt:0x46524545,                         // keeps a free digi unrelated to the spawned digi of the same seed
  rarity:[.55,.27,.12],                    // the same odds as spawned digis, cut off after Rare
  upgrades:["blade","shield","speakers","cables"],
  frames:["hover","orb","mini","bell"],    // 4 of the 16 bodies
  widths:[5,6], heights:[8,9],             // slim and cube heads only, no wide head and no side panel
  antennas:["rabbit ears","mast","no antenna"],
  chests:["core","plain"],
  eyes:[["o","o"],["O","O"],["^","^"],["-","-"],["●","●"],["u","u"],["'","'"],["=","="]],
  mouths:["_",".","-","~","w","v","o","u"],
  // the free look: a muted casing and metal. Only the screen and the accents carry the type's colour
  casing:{hues:[40,205,20],sat:[6,16],light:[70,48,24]},
  metal:{turn:[150,180,210],sat:[6,14]},
  budget:[230,265,300],
  moves:{Signal:["Ping","Carrier"],Noise:["Hiss","Crackle"],Cipher:["Scramble","Key Tap"],Cache:["Recall","Preload"],
         Kernel:["Boot Kick","Interrupt"],Entropy:["Fizzle","Drift"],Latent:["Daydream","Hunch"]},
  basic:["Bonk","Nudge","Blink","Beep","Wiggle","Reboot"],
  tend:["dramatic","sleepy","paranoid","show-off","polite","chaotic","nerdy","competitive","doomer","wholesome","hungry","gossip"]
};

/* gives the same shape as makeDigi, so everything that draws or reads a digi takes either. free:true marks it */
function makeFreeDigi(seed){
  const r=mulberry32((seed^FREE.salt)>>>0);
  const rf=(a,b)=>a+r()*(b-a), ri=(a,b)=>a+Math.floor(r()*(b-a+1));
  const pick=a=>a[Math.floor(r()*a.length)], chance=p=>r()<p;

  const rr=r()*FREE.rarity.reduce((a,b)=>a+b,0), rar=rr<FREE.rarity[0]?0:rr<FREE.rarity[0]+FREE.rarity[1]?1:2;
  const ti=ri(0,6), type=TYPES[ti], plan=pick(FREE.frames);
  let G=[];for(let y=0;y<H;y++)G.push(new Uint8Array(24));
  const set=(x,y,c)=>{if(x>=0&&x<24&&y>=0&&y<H)G[y][x]=c};
  const rect=(x,y,w,h,c)=>{for(let j=0;j<h;j++)for(let i=0;i<w;i++)set(x+i,y+j,c)};
  const m=(dx,y,w,h,c)=>{if(w<1||h<1)return;rect(12+dx,y,w,h,c);rect(12-dx-w,y,w,h,c)};

  // the head always ends on row 12, the body gets rows 13 to 23
  const hx=pick(FREE.widths), hh=pick(FREE.heights), ht=13-hh, hb=12, tt=14, ao=ht-3;

  const ups=rar===2?[pick(FREE.upgrades)]:[];

  // body, stamped from its frame
  const F=FRAMES[plan], CH={M:2,S:1,A:3,D:5,G:6,F:11,C:7};
  let reach=0;
  F.t.forEach((row,j)=>{for(let dx=0;dx<12;dx++){const ch=row[dx];if(ch===".")continue;m(dx,13+j,1,1,CH[ch.toUpperCase()]);if(j>=1&&j<=3)reach=Math.max(reach,dx+1)}});
  const hand={x:12+F.hand[0],y:13+F.hand[1]};
  const chest=pick(FREE.chests), cy=13+F.chest;
  if(chest==="core")[12,11].forEach(x=>{for(let j=0;j<2;j++)if(G[cy+j]&&G[cy+j][x])G[cy+j][x]=7});
  if(ups.includes("speakers")){const sx=Math.min(8,reach);m(sx,13,3,4,2);m(sx+1,14,1,1,5);m(sx+1,16,1,1,6)}

  // head and screen
  m(0,ht,hx,hh,1);
  const bz=chance(.4)?2:1;
  const sx0=12-hx+1, sy0=ht+1, sy1=hb-bz, sx1=11+hx-1;
  rect(sx0,sy0,sx1-sx0+1,sy1-sy0+1,10);
  if(bz===2){set(sx0,hb-1,6);set(sx1,hb-1,5);set(sx1-1,hb-1,5)}
  const ant=pick(FREE.antennas);
  if(ant==="rabbit ears"){for(let i=0;i<3;i++){set(10-i,ao+2-i,2);set(13+i,ao+2-i,2)}set(8,ao,3);set(15,ao,3)}
  else if(ant==="mast"){m(0,ao+1,1,2,2);m(0,ao,1,1,6)}
  if(ups.includes("cables")){m(hx,hb-2,1,1,6);m(hx,hb-1,1,2,3);m(hx-1,hb+1,1,1,3)}
  if(ups.includes("shield")){const x=23-hand.x-2;rect(x,hand.y-3,3,6,3);rect(x+1,hand.y-2,1,4,6)}
  if(ups.includes("blade")){for(let i=0;i<7;i++){set(hand.x+1+i,hand.y-i,6);set(hand.x+2+i,hand.y-i,6)}}

  // colour
  const th=type.hue+rf(-10,10), C=FREE.casing, M=FREE.metal;
  const hs=pick(C.hues), ss=rf(C.sat[0],C.sat[1]), lb=pick(C.light);
  const PAL={1:[hs,ss,[lb,Math.min(92,lb+18),Math.max(8,lb-20)]],
             2:[hs+pick(M.turn),rf(M.sat[0],M.sat[1]),[46,64,28]],
             3:[th,90,[60,80,40]]};
  const tl=hsl(hs+pick([180,150,210]),rf(10,18),rf(24,31));
  const empty=(x,y)=>x<0||x>=24||y<0||y>=H||!G[y][x];
  const rgb=[];
  for(let y=0;y<H;y++){const row=[];for(let x=0;x<24;x++){
    const id=G[y][x]; let c=null;
    if(PAL[id]){
      const sh=(empty(x+1,y)||empty(x,y+1))?2:(empty(x-1,y)||empty(x,y-1))?1:0, p=PAL[id];
      c=hsl(p[0]-(sh===2?14:0),p[1],p[2][sh]);
    }else if(id===5)c=[14,10,26];
    else if(id===6)c=hsl(th,100,80);
    else if(id===7)c=hsl(th,100,66);
    else if(id===10)c=(x===sx0&&y===sy0)?hsl(th,40,17):hsl(th,55,7);
    else if(id===11)c=[255,170,50];
    row.push(c)}rgb.push(row)}

  // face: always the tight one line face
  const face={line:true,eyes:pick(FREE.eyes),mouth:pick(FREE.mouths),brow:null,cheek:null};
  const faceText=`(${face.eyes[0]}${face.mouth}${face.eyes[1]})`;

  // sheet
  const setName=hx===6?"Cube head":"Slim head";
  const setBoost=hx===6?{2:1.1}:{3:1.15};
  const antBoost=ant==="mast"?{4:1.15}:ant==="rabbit ears"?{4:1.1}:{};
  const w=F.bias.map(v=>v*rf(.75,1.25));
  [setBoost,antBoost].concat(ups.map(u=>ATT[u].boost)).forEach(b=>{for(const i in b)w[i]*=b[i]});
  const tot=w.reduce((a,b)=>a+b,0);
  const stats=w.map(v=>Math.max(12,Math.min(99,Math.round(v/tot*FREE.budget[rar]))));
  let name=pick(SYL)+(chance(.55)?pick(SYL):"")+pick(END);
  name=name[0].toUpperCase()+name.slice(1);
  const m1=pick(FREE.moves[type.n]), moves=[[m1,ri(8,14)*5],[pick(FREE.basic),ri(6,12)*5]];
  const skills=[], combos=[];
  ups.forEach(u=>{const a=ATT[u];moves.push([a.move,ri(11,19)*5]);skills.push({n:a.skill[0],d:a.skill[1]});
    combos.push({steps:[a.move,m1],seq:`${a.move} then ${m1}`,n:a.fin[0],d:pick(CEFF)})});
  const tag=b=>{const t=Object.keys(b).filter(i=>b[i]>1).map(i=>STATS[i]);return t.length?t.join(", "):null};
  const cap=x=>x[0].toUpperCase()+x.slice(1);
  const frameTag=STATS.filter((x,i)=>F.bias[i]>1).join(", ")||"balanced";
  const traits=[[cap(plan)+" frame",frameTag],[setName,tag(setBoost)],[cap(ant),tag(antBoost)]].concat(ups.map(u=>[cap(u),tag(ATT[u].boost)])).concat([["Face "+faceText,null]]);

  const tpool=FREE.tend.slice(), tend=[];
  for(let i=0;i<2;i++)tend.push(tpool.splice(Math.floor(r()*tpool.length),1)[0]);
  const bank=[];
  tend.forEach(t=>{const ws=TEND[t].w.slice();for(let i=0;i<4;i++)bank.push(ws.splice(Math.floor(r()*ws.length),1)[0])});

  return {free:true,gen:FREE_VERSION,seed,rar,tend,bank,setName,ant,type:type.n,ti,plan,G,rgb,h:th,face,faceText,faceRGB:hsl(th,100,76),
    scr:{x0:sx0,x1:sx1,y0:sy0,y1:sy1},tile:`rgb(${tl[0]},${tl[1]},${tl[2]})`,
    stats,name,moves,skills,combos,traits,ups,geo:{hand,hb,tt,hx,ao},
    beats:TYPES[(ti+1)%7].n, weak:TYPES[(ti+6)%7].n,
    token:null, hex:seed.toString(16).padStart(8,"0")};
}
